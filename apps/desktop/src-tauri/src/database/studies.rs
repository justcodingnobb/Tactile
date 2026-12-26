//! Local studies use the existing settings table for typed configuration.
//! No input stream, arbitrary notes, device identity or per-app data.
use super::{Store, StoreError};
use chrono::{DateTime, Duration, FixedOffset, NaiveDate};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tactile_core::models::{AggregatedBucket, KeyCount};
use tactile_core::stats::rank_keys;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub(crate) enum Layout {
    #[serde(rename = "104")]
    Full,
    #[serde(rename = "98")]
    Compact,
    #[serde(rename = "87")]
    Tenkeyless,
    #[serde(rename = "75")]
    L75,
    #[serde(rename = "65")]
    L65,
    #[serde(rename = "60")]
    L60,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Goal {
    Mouse,
    Travel,
    Navigation,
    Shortcuts,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub(crate) enum Action {
    Read,
    Start {
        layout: Layout,
    },
    Stop,
    Discard,
    Create {
        goal: Goal,
        start: NaiveDate,
        days: u8,
    },
    Delete {
        id: u64,
    },
}

impl Action {
    pub fn needs_flush(&self) -> bool {
        matches!(self, Self::Start { .. } | Self::Stop | Self::Create { .. })
    }
}

type Timestamp = DateTime<FixedOffset>;

#[derive(Serialize, Deserialize)]
struct Trial {
    layout: Layout,
    started_at: Timestamp,
    ended_at: Option<Timestamp>,
    counts: BTreeMap<String, u64>,
}

#[derive(Serialize, Deserialize)]
struct Plan {
    id: u64,
    goal: Goal,
    start: NaiveDate,
    days: u8,
}

#[derive(Default, Serialize, Deserialize)]
struct Plans {
    experiments: Vec<Plan>,
    last_id: u64,
}

#[derive(Serialize)]
pub(crate) struct Studies {
    simulation: Option<Simulation>,
    experiments: Vec<Experiment>,
}

#[derive(Serialize)]
struct Simulation {
    layout: Layout,
    started_at: Timestamp,
    ended_at: Option<Timestamp>,
    keys: Vec<KeyCount>,
}

#[derive(Serialize)]
struct Experiment {
    id: u64,
    goal: Goal,
    days: u8,
    before: Sample,
    after: Sample,
    complete: bool,
}

#[derive(Default, Serialize)]
struct Sample {
    start: NaiveDate,
    end: NaiveDate,
    recorded_days: u32,
    key_presses: u64,
    clicks: u64,
    shortcut_presses: u64,
    arrows: u64,
    distance_px: f64,
    active_seconds: u64,
}

fn load_trial(db: &Connection) -> Result<Option<Trial>, StoreError> {
    let value: Option<String> = db
        .prepare_cached("SELECT value FROM settings WHERE key='simulation'")?
        .query_row([], |row| row.get(0))
        .optional()?;
    value
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| StoreError::SettingsSerialization)
}

fn save_trial(db: &Connection, trial: &Trial) -> Result<(), StoreError> {
    let value = serde_json::to_string(trial).map_err(|_| StoreError::SettingsSerialization)?;
    db.prepare_cached(
        "INSERT INTO settings(key,value) VALUES ('simulation', ?1)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )?
    .execute([value])?;
    Ok(())
}

/// Keep one aggregate per key, in the same transaction as the dashboard.
/// Local date changes, restarts and retried writes cannot lose or duplicate counts.
pub(super) fn record_trial(
    tx: &Transaction<'_>,
    buckets: &[AggregatedBucket],
) -> Result<(), StoreError> {
    if buckets.iter().all(|b| b.metrics.keys.is_empty()) {
        return Ok(());
    }
    let mut trial = match load_trial(tx) {
        Ok(Some(trial)) if trial.ended_at.is_none() => trial,
        // An unreadable optional record must not prevent normal stats writes.
        Ok(_) | Err(StoreError::SettingsSerialization) => return Ok(()),
        Err(error) => return Err(error),
    };
    for (key, count) in buckets.iter().flat_map(|b| &b.metrics.keys) {
        *trial.counts.entry(key.clone()).or_default() += count;
    }
    save_trial(tx, &trial)
}

impl Store {
    pub(crate) fn studies(&self, action: Action, now: Timestamp) -> Result<Studies, StoreError> {
        let today = now.date_naive();
        let saved: Option<String> = self
            .connection
            .query_row(
                "SELECT value FROM settings WHERE key = 'studies'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        let mut plans: Plans = saved
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| StoreError::SettingsSerialization)?
            .unwrap_or_default();
        let mut trial = load_trial(&self.connection)?;
        match action {
            Action::Read => {}
            Action::Start { layout } if trial.is_none() => {
                trial = Some(Trial {
                    layout,
                    started_at: now,
                    ended_at: None,
                    counts: BTreeMap::new(),
                });
            }
            Action::Stop => {
                let running = trial
                    .as_mut()
                    .filter(|t| t.ended_at.is_none())
                    .ok_or(StoreError::InvalidStudy)?;
                running.ended_at = Some(now);
            }
            Action::Discard if trial.as_ref().is_some_and(|t| t.ended_at.is_some()) => {
                trial = None;
            }
            Action::Create { goal, start, days }
                if matches!(days, 7 | 14 | 28)
                    && (0..=365).contains(&(today - start).num_days()) =>
            {
                plans.last_id += 1;
                plans.experiments.insert(
                    0,
                    Plan {
                        id: plans.last_id,
                        goal,
                        start,
                        days,
                    },
                );
            }
            Action::Delete { id } => {
                let index = plans
                    .experiments
                    .iter()
                    .position(|x| x.id == id)
                    .ok_or(StoreError::InvalidStudy)?;
                plans.experiments.remove(index);
            }
            _ => return Err(StoreError::InvalidStudy),
        }
        let windows: Vec<_> = plans
            .experiments
            .iter()
            .map(|plan| {
                let elapsed = ((today - plan.start).num_days() + 1).clamp(1, i64::from(plan.days));
                let start = plan.start - Duration::days(elapsed);
                let end = plan.start + Duration::days(elapsed - 1);
                (plan, start, end)
            })
            .collect();
        let bounds = windows
            .iter()
            .map(|&(_, start, end)| (start, end))
            .reduce(|(a, b), (start, end)| (a.min(start), b.max(end)));
        let daily = match bounds {
            Some((start, end)) => self.daily_samples(start, end)?,
            None => BTreeMap::new(),
        };
        let experiments = windows
            .into_iter()
            .map(|(plan, start, end)| Experiment {
                id: plan.id,
                goal: plan.goal,
                days: plan.days,
                before: sample(&daily, start, plan.start - Duration::days(1)),
                after: sample(&daily, plan.start, end),
                complete: today > end,
            })
            .collect();
        match action {
            Action::Read => {}
            Action::Start { .. } | Action::Stop => {
                save_trial(
                    &self.connection,
                    trial.as_ref().ok_or(StoreError::InvalidStudy)?,
                )?;
            }
            Action::Discard => {
                self.connection
                    .execute("DELETE FROM settings WHERE key='simulation'", [])?;
            }
            Action::Create { .. } | Action::Delete { .. } => {
                let value =
                    serde_json::to_string(&plans).map_err(|_| StoreError::SettingsSerialization)?;
                self.connection.execute(
                    "INSERT INTO settings(key,value) VALUES ('studies', ?1)
                     ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    [value],
                )?;
            }
        }
        let simulation = trial.map(|trial| Simulation {
            layout: trial.layout,
            started_at: trial.started_at,
            ended_at: trial.ended_at,
            keys: rank_keys(trial.counts),
        });
        Ok(Studies {
            simulation,
            experiments,
        })
    }

    fn daily_samples(
        &self,
        start: NaiveDate,
        end: NaiveDate,
    ) -> Result<BTreeMap<NaiveDate, Sample>, StoreError> {
        // Stacking rows keeps arrow counts independent of the number of day buckets.
        let mut stmt = self.connection.prepare_cached(
            "WITH events AS (
                SELECT local_date, 1 AS recorded, key_presses,
                    left_clicks+right_clicks+middle_clicks+side1_clicks+side2_clicks+other_clicks AS clicks,
                    shortcut_presses, distance_px, active_seconds, 0 AS arrows
                FROM bucket_metrics WHERE granularity='day' AND local_date BETWEEN ?1 AND ?2
                UNION ALL
                SELECT local_date, 0, 0, 0, 0, 0, 0, count FROM daily_key_counts
                WHERE local_date BETWEEN ?1 AND ?2
                  AND key_id IN ('arrow_left','arrow_right','arrow_up','arrow_down')
             )
             SELECT local_date, MAX(recorded), SUM(key_presses), SUM(clicks), SUM(shortcut_presses),
                    SUM(distance_px), SUM(active_seconds), SUM(arrows)
             FROM events GROUP BY local_date",
        )?;
        let rows = stmt.query_map(params![start.to_string(), end.to_string()], |row| {
            let date = row.get::<_, String>(0)?.parse().map_err(|err| {
                rusqlite::Error::FromSqlConversionFailure(
                    0,
                    rusqlite::types::Type::Text,
                    Box::new(err),
                )
            })?;
            Ok((
                date,
                Sample {
                    start: date,
                    end: date,
                    recorded_days: row.get(1)?,
                    key_presses: row.get(2)?,
                    clicks: row.get(3)?,
                    shortcut_presses: row.get(4)?,
                    distance_px: row.get(5)?,
                    active_seconds: row.get(6)?,
                    arrows: row.get(7)?,
                },
            ))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
}

fn sample(daily: &BTreeMap<NaiveDate, Sample>, start: NaiveDate, end: NaiveDate) -> Sample {
    let mut result = Sample {
        start,
        end,
        ..Default::default()
    };
    for (_, day) in daily.range(start..=end) {
        result.recorded_days += day.recorded_days;
        result.key_presses += day.key_presses;
        result.clicks += day.clicks;
        result.shortcut_presses += day.shortcut_presses;
        result.distance_px += day.distance_px;
        result.active_seconds += day.active_seconds;
        result.arrows += day.arrows;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::tests::sample_bucket;

    fn at(day: u32) -> Timestamp {
        format!("2026-10-{day:02}T16:00:00+08:00").parse().unwrap()
    }

    #[test]
    fn trial_excludes_earlier_keys_crosses_midnight_and_freezes() {
        let mut store = Store::open_in_memory().unwrap();
        store.write_buckets(&[sample_bucket(20)]).unwrap();
        let start = || Action::Start {
            layout: Layout::L65,
        };
        let initial = store.studies(start(), at(20)).unwrap().simulation.unwrap();
        assert!(initial.keys.is_empty());
        assert!(store.studies(start(), at(20)).is_err());
        assert!(store.studies(Action::Discard, at(20)).is_err());
        let mut next = sample_bucket(21);
        next.metrics.keys.push(("arrow_left".into(), 2));
        store.write_buckets(&[sample_bucket(20), next]).unwrap();
        let stopped = store
            .studies(Action::Stop, at(21))
            .unwrap()
            .simulation
            .unwrap();
        assert_eq!(stopped.keys[0].count, 14);
        assert_eq!(stopped.keys[1].count, 2);
        store.write_buckets(&[sample_bucket(21)]).unwrap();
        let reopen = store
            .studies(Action::Read, at(22))
            .unwrap()
            .simulation
            .unwrap();
        assert_eq!(reopen.keys, stopped.keys);
        assert_eq!(reopen.ended_at, Some(at(21)));
        assert!(
            store
                .studies(Action::Discard, at(22))
                .unwrap()
                .simulation
                .is_none()
        );
        assert!(store.studies(Action::Stop, at(22)).is_err());
    }

    #[test]
    fn simulation_survives_local_date_rollback_and_transaction_retry() {
        let mut store = Store::open_in_memory().unwrap();
        let started = "2026-10-21T00:05:00+08:00".parse().unwrap();
        let ended = "2026-10-20T18:10:00+01:00".parse().unwrap();
        store
            .studies(
                Action::Start {
                    layout: Layout::L60,
                },
                started,
            )
            .unwrap();
        let buckets = [sample_bucket(21), sample_bucket(20)];
        let transaction = store.connection.transaction().unwrap();
        record_trial(&transaction, &buckets).unwrap();
        transaction.rollback().unwrap();
        store.write_buckets(&buckets).unwrap();
        let result = store
            .studies(Action::Stop, ended)
            .unwrap()
            .simulation
            .unwrap();
        assert_eq!(result.keys[0].count, 14);
        assert_eq!(result.ended_at, Some(ended));
    }

    fn create(day: u32, days: u8) -> Action {
        Action::Create {
            goal: Goal::Mouse,
            start: at(day).date_naive(),
            days,
        }
    }

    #[test]
    fn samples_match_calendar_windows_and_count_only_recorded_days() {
        let mut store = Store::open_in_memory().unwrap();
        let mut changed = sample_bucket(21);
        changed.metrics.keys.push(("arrow_up".to_owned(), 5));
        store
            .write_buckets(&[
                sample_bucket(16),
                sample_bucket(18),
                sample_bucket(20),
                changed,
                sample_bucket(27),
            ])
            .unwrap();
        let snapshot = store.studies(create(20, 7), at(22)).unwrap();
        let first = &snapshot.experiments[0];
        assert_eq!(first.before.start, at(17).date_naive());
        assert_eq!(first.before.end, at(19).date_naive());
        assert_eq!(first.before.recorded_days, 1);
        assert_eq!(first.after.recorded_days, 2);
        assert_eq!(first.after.key_presses, 40);
        assert_eq!(first.after.arrows, 5);
        assert_eq!(first.after.clicks, 8);
        assert!(!first.complete);
        let finished = store.studies(Action::Read, at(28)).unwrap();
        assert!(finished.experiments[0].complete);
        assert_eq!(finished.experiments[0].after.end, at(26).date_naive());
        assert_eq!(finished.experiments[0].after.key_presses, 40);
        assert!(store.studies(create(29, 7), at(28)).is_err());
        assert!(store.studies(create(22, 3), at(28)).is_err());
        assert!(
            store
                .studies(Action::Delete { id: first.id }, at(28))
                .unwrap()
                .experiments
                .is_empty()
        );
        let daily = store
            .daily_samples(at(20).date_naive(), at(21).date_naive())
            .unwrap();
        assert_eq!(
            sample(&daily, at(20).date_naive(), at(21).date_naive()).key_presses,
            40
        );
    }

    #[test]
    fn overlapping_samples_share_days_without_multiplying_arrows() {
        let mut store = Store::open_in_memory().unwrap();
        let mut mouse_only = sample_bucket(18);
        mouse_only.metrics.keys.clear();
        mouse_only.metrics.key_presses = 0;
        mouse_only.metrics.shortcut_presses = 0;
        let mut shared = sample_bucket(20);
        shared
            .metrics
            .keys
            .extend([("arrow_up".into(), 3), ("arrow_left".into(), 2)]);
        store.write_buckets(&[mouse_only, shared]).unwrap();
        store.connection.execute(
            "INSERT INTO bucket_metrics (granularity,bucket_start_utc,local_date,local_hour,key_presses)
             VALUES ('day',0,'2026-10-20',0,6)",
            [],
        ).unwrap();

        store.studies(create(20, 7), at(22)).unwrap();
        let snapshot = store.studies(create(21, 7), at(22)).unwrap();
        let [new, old] = &snapshot.experiments[..] else {
            panic!()
        };
        assert_eq!(old.before.recorded_days, 1);
        assert_eq!(old.before.key_presses, 0);
        assert_eq!(old.before.arrows, 0);
        assert_eq!(old.before.clicks, 4);
        for window in [&old.after, &new.before] {
            assert_eq!(window.recorded_days, 1);
            assert_eq!(window.key_presses, 26);
            assert_eq!(window.arrows, 5);
            assert_eq!(window.shortcut_presses, 4);
            assert_eq!(window.active_seconds, 9);
            assert_eq!(window.distance_px, 1500.0);
        }
        assert_eq!(new.after.recorded_days, 0);
        assert_eq!(new.after.arrows, 0);
        assert_eq!(new.after.key_presses, 0);
    }

    #[test]
    fn clearing_statistics_removes_studies_and_preserves_preferences() {
        let mut store = Store::open_in_memory().unwrap();
        let settings = tactile_core::models::AppSettings {
            check_updates: false,
            ..Default::default()
        };
        store.save_settings(&settings).unwrap();
        store.studies(create(20, 7), at(21)).unwrap();
        store
            .studies(
                Action::Start {
                    layout: Layout::Compact,
                },
                at(21),
            )
            .unwrap();
        store.clear_range(None).unwrap();
        let result = store.studies(Action::Read, at(21)).unwrap();
        assert!(result.experiments.is_empty() && result.simulation.is_none());
        assert_eq!(store.settings().unwrap(), settings);
    }

    #[test]
    fn study_options_accept_only_known_layouts_and_goals() {
        assert!(serde_json::from_str::<Action>(r#"{"type":"start","layout":"65"}"#).is_ok());
        assert!(serde_json::from_str::<Action>(r#"{"type":"start","layout":"other"}"#).is_err());
        assert!(
            serde_json::from_str::<Action>(
                r#"{"type":"create","goal":"free-text","start":"2026-10-20","days":7}"#
            )
            .is_err()
        );
    }
}

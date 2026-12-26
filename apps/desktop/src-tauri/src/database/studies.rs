//! Local studies use the existing settings table for typed configuration.
//! No input stream, arbitrary notes, device identity or per-app data.
use super::{Store, StoreError};
use chrono::{DateTime, Duration, FixedOffset, NaiveDate};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tactile_core::models::{KeyCount, TimeRange};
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
    // Running: counts already recorded today at start. Stopped: final deltas.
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
    trial: Option<Trial>,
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

#[derive(Serialize)]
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
        let write = !matches!(action, Action::Read);
        match action {
            Action::Read => {}
            Action::Start { layout } if plans.trial.is_none() => {
                let counts = self.key_totals(&TimeRange {
                    start_local_day: today,
                    end_local_day: today,
                })?;
                plans.trial = Some(Trial {
                    layout,
                    started_at: now,
                    ended_at: None,
                    counts: counts.into_iter().collect(),
                });
            }
            Action::Stop => {
                let trial = plans
                    .trial
                    .as_mut()
                    .filter(|t| t.ended_at.is_none())
                    .ok_or(StoreError::InvalidStudy)?;
                trial.counts = self.trial_counts(trial, today)?;
                trial.ended_at = Some(now);
            }
            Action::Discard if plans.trial.as_ref().is_some_and(|t| t.ended_at.is_some()) => {
                plans.trial = None;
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
        let simulation = plans
            .trial
            .as_ref()
            .map(|trial| -> Result<_, StoreError> {
                Ok(Simulation {
                    layout: trial.layout,
                    started_at: trial.started_at,
                    ended_at: trial.ended_at,
                    keys: rank_keys(self.trial_counts(trial, today)?),
                })
            })
            .transpose()?;
        let experiments = plans
            .experiments
            .iter()
            .map(|plan| {
                let elapsed = ((today - plan.start).num_days() + 1).clamp(1, i64::from(plan.days));
                let end = plan.start + Duration::days(elapsed - 1);
                Ok(Experiment {
                    id: plan.id,
                    goal: plan.goal,
                    days: plan.days,
                    before: self.sample(
                        plan.start - Duration::days(elapsed),
                        plan.start - Duration::days(1),
                    )?,
                    after: self.sample(plan.start, end)?,
                    complete: today > end,
                })
            })
            .collect::<Result<_, StoreError>>()?;
        if write {
            let value =
                serde_json::to_string(&plans).map_err(|_| StoreError::SettingsSerialization)?;
            self.connection.execute(
                "INSERT INTO settings(key,value) VALUES ('studies', ?1)
                 ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                [value],
            )?;
        }
        Ok(Studies {
            simulation,
            experiments,
        })
    }

    fn trial_counts(
        &self,
        trial: &Trial,
        today: NaiveDate,
    ) -> Result<BTreeMap<String, u64>, StoreError> {
        if trial.ended_at.is_some() {
            return Ok(trial.counts.clone());
        }
        let range = TimeRange {
            start_local_day: trial.started_at.date_naive(),
            end_local_day: today,
        };
        Ok(self
            .key_totals(&range)?
            .into_iter()
            .filter_map(|(id, count)| {
                let count =
                    count.saturating_sub(trial.counts.get(&id).copied().unwrap_or_default());
                (count > 0).then_some((id, count))
            })
            .collect())
    }

    fn sample(&self, start: NaiveDate, end: NaiveDate) -> Result<Sample, StoreError> {
        let mut stmt = self.connection.prepare_cached(
            "SELECT COUNT(DISTINCT local_date), COALESCE(SUM(key_presses),0),
                COALESCE(SUM(left_clicks+right_clicks+middle_clicks+side1_clicks+side2_clicks+other_clicks),0),
                COALESCE(SUM(shortcut_presses),0), COALESCE(SUM(distance_px),0),
                COALESCE(SUM(active_seconds),0),
                (SELECT COALESCE(SUM(count),0) FROM daily_key_counts WHERE local_date BETWEEN ?1 AND ?2
                 AND key_id IN ('arrow_left','arrow_right','arrow_up','arrow_down'))
             FROM bucket_metrics WHERE granularity='day' AND local_date BETWEEN ?1 AND ?2",
        )?;
        Ok(
            stmt.query_row(params![start.to_string(), end.to_string()], |row| {
                Ok(Sample {
                    start,
                    end,
                    recorded_days: row.get(0)?,
                    key_presses: row.get(1)?,
                    clicks: row.get(2)?,
                    shortcut_presses: row.get(3)?,
                    distance_px: row.get(4)?,
                    active_seconds: row.get(5)?,
                    arrows: row.get(6)?,
                })
            })?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::tests::sample_bucket;

    fn at(day: u32) -> Timestamp {
        format!("2026-10-{day:02}T16:00:00+08:00").parse().unwrap()
    }

    #[test]
    fn trial_subtracts_earlier_keys_crosses_midnight_and_freezes() {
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
        assert_eq!(
            store
                .sample(at(20).date_naive(), at(21).date_naive())
                .unwrap()
                .key_presses,
            40
        );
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

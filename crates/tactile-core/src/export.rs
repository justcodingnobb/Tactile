use crate::models::{ExportBundle, Heatmap, StatsSnapshot};

pub fn build_json_export(bundle: &ExportBundle) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(bundle)
}

pub fn build_csv_bundle(bundle: &ExportBundle, click_grid: &Heatmap) -> Vec<(String, String)> {
    let mut files = Vec::new();
    files.push((
        "totals.csv".into(),
        format!(
            "distance_px,distance_km,key_presses,shortcut_presses,shortcut_ratio,clicks,active_seconds,wheel_up,wheel_down,left_clicks,right_clicks,middle_clicks,side1_clicks,side2_clicks,other_clicks\n{},{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
            bundle.totals.distance_px,
            bundle.totals.distance_km,
            bundle.totals.key_presses,
            bundle.totals.shortcut_presses,
            bundle.totals.shortcut_ratio,
            bundle.totals.clicks,
            bundle.totals.active_seconds,
            bundle.totals.wheel_up,
            bundle.totals.wheel_down,
            bundle.totals.left_clicks,
            bundle.totals.right_clicks,
            bundle.totals.middle_clicks,
            bundle.totals.side1_clicks,
            bundle.totals.side2_clicks,
            bundle.totals.other_clicks
        ),
    ));
    let mut daily = String::from("date,distance_px,key_presses,clicks,active_seconds\n");
    for point in &bundle.daily {
        daily.push_str(&format!(
            "{},{},{},{},{}\n",
            point.date, point.distance_px, point.key_presses, point.clicks, point.active_seconds
        ));
    }
    files.push(("daily.csv".into(), daily));
    let mut keys = String::from("key_id,label,count\n");
    for key in &bundle.keys {
        keys.push_str(&format!(
            "{},{},{}\n",
            key.key_id,
            csv_escape(&key.label),
            key.count
        ));
    }
    files.push(("keys.csv".into(), keys));
    let mut buttons = String::from("button,count\n");
    for button in &bundle.buttons {
        buttons.push_str(&format!("{:?},{}\n", button.button, button.count));
    }
    files.push(("buttons.csv".into(), buttons));
    let mut grid = String::from("row,column,count\n");
    for (index, value) in click_grid.cells.iter().enumerate() {
        grid.push_str(&format!(
            "{},{},{}\n",
            index / click_grid.columns,
            index % click_grid.columns,
            value
        ));
    }
    files.push(("click-grid.csv".into(), grid));
    files.push((
        "metadata.csv".into(),
        format!(
            "schema_version,range_start,range_end,timezone,app_version\n{},{},{},{},{}\n",
            bundle.schema_version,
            bundle.range.start_local_day,
            bundle.range.end_local_day,
            csv_escape(&bundle.timezone),
            bundle.app_version
        ),
    ));
    files
}

pub fn sanitize_filename(input: &str) -> String {
    let filtered: String = input
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.') {
                ch
            } else {
                '-'
            }
        })
        .collect();
    if filtered.is_empty() {
        "tactile-export".into()
    } else {
        filtered
    }
}

fn csv_escape(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

pub fn demo_snapshot() -> StatsSnapshot {
    serde_json::from_str(include_str!("demo.json")).expect("demo snapshot fixture")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ButtonCount, KeyCount, PointerButton, TimeRange, Totals};
    use chrono::{NaiveDate, Utc};

    fn fixture() -> ExportBundle {
        ExportBundle {
            schema_version: 1,
            exported_at: Utc::now(),
            app_version: "0.1.0".into(),
            range: TimeRange {
                start_local_day: NaiveDate::from_ymd_opt(2026, 10, 20).unwrap(),
                end_local_day: NaiveDate::from_ymd_opt(2026, 10, 26).unwrap(),
            },
            timezone: "Asia/Shanghai".into(),
            totals: Totals::default(),
            daily: vec![],
            keys: vec![KeyCount {
                key_id: "space".into(),
                label: "Space".into(),
                count: 2,
            }],
            buttons: vec![ButtonCount {
                button: PointerButton::Left,
                count: 1,
            }],
            click_grid: Heatmap {
                columns: 24,
                rows: 16,
                cells: vec![0; 24 * 16],
                max_value: 0,
                filtered_total: 0,
            },
        }
    }

    #[test]
    fn json_export_contains_schema_version() {
        let json = build_json_export(&fixture()).unwrap();
        assert!(json.contains("\"schema_version\": 1"));
    }

    #[test]
    fn csv_bundle_has_no_individual_device_identifier() {
        let bundle = fixture();
        let files = build_csv_bundle(&bundle, &bundle.click_grid);
        assert_eq!(files.len(), 6);
        assert!(!files.iter().any(|(_, body)| body.contains("device_id")));
    }

    #[test]
    fn unsafe_filename_characters_are_replaced() {
        assert_eq!(sanitize_filename("轨迹 2026/10"), "轨迹-2026-10");
    }
}

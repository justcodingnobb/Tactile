# Privacy

Tactile is designed as an offline, local-only input statistics tool. It does
not include an account system, cloud sync, advertising, analytics, or usage
telemetry. Its only network request is the optional update check to
`github.com`. The check sends no statistics, input data, or device identifier.
As with any HTTP request, GitHub receives standard request metadata such as the
IP address, updater user agent, and request time. Disable automatic checks in
Settings at any time.

## Data Stored

The local SQLite database contains aggregate counters and preferences.

- Pointer distance in logical pixels, scroll direction, and button counts.
- Per-physical-key press counts and shortcut-press counts.
- Clicks in a 24 by 16 grid normalized to the main display.
- Active seconds and minute, hour, and local-day aggregates.
- Local preferences such as theme, language, autostart, shortcuts,
  onboarding completion, update checks and break reminders.
- Lab simulation layout, start and end timestamps, and per-key totals for
  that session. These counts may cover a shorter interval than a minute.
- Experiment IDs, predefined goals, local start dates and durations.
  Comparisons are calculated from daily aggregates.

The break timer uses recent activity timestamps in memory only. It does
not retain reminder history. The last update-check attempt is stored in
webview local storage.

The database does not store typed text, individual key sequences, clipboard
contents, application names, window titles, screen contents, or raw pointer
paths. Diagnostics contain the generation time, app version, platform,
architecture, capture and permission status, and storage information.

## Retention

- Minute buckets: 48 hours.
- Hourly aggregates: 90 days.
- Daily aggregates and daily key/click summaries: retained until manually
  cleared.
- Lab simulations and experiment plans persist until deleted in Lab or
  cleared with all statistics. Removing a study keeps the underlying counts.

Clear data in Settings deletes all statistics, simulations and experiments
from the app database. Preferences remain.
Operating-system backups may retain copies outside the app's control.

## Storage Location

The database is named `tactile.db` and lives in the operating system's
per-user application-data directory for Tactile. Data is protected by the
local OS account and disk permissions. The app does not add its own database
encryption.

On Windows, the default location is typically under
`%APPDATA%\com.tactile.desktop` or `%LOCALAPPDATA%\com.tactile.desktop`.
On macOS, it is typically under
`~/Library/Application Support/com.tactile.desktop`.

## Platform Limitations

On macOS, reading keyboard and pointer events requires Input Monitoring.
Secure input suppresses key counting while active. On Windows, secure fields
and elevated applications have platform-level limitations and may not be
detectable; users should pause capture for private input.

The app binds two global shortcuts by default. Disable them in Settings if they
conflict with other software. Tray and shortcut state are local only.

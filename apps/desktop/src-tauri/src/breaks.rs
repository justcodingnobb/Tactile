//! An opt-in, session-only timer. It receives one timestamp per active batch,
//! never key identities, pointer positions or the contents of an input event.
use crate::runtime::{RuntimeState, lock};
use chrono::Utc;
use tactile_core::models::{AppSettings, BreakSettings, LanguagePreference, ThemePreference};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const MINUTE: i64 = 60_000;
const QUIET: i64 = 10_000;
const LABEL: &str = "break-reminder";

struct Session {
    last_input: i64,
    due: i64,
    prompted: Option<i64>,
}

pub(crate) struct BreakTimer {
    prefs: BreakSettings,
    session: Option<Session>,
}

impl BreakTimer {
    pub fn new(prefs: BreakSettings) -> Self {
        Self {
            prefs,
            session: None,
        }
    }

    pub fn reset(&mut self) {
        self.session = None;
    }

    fn expire(&mut self, now: i64) {
        // Wall time includes sleep. Treat a backwards clock jump as a new session.
        if self.session.as_ref().is_some_and(|s| {
            now < s.last_input
                || now - s.last_input >= i64::from(self.prefs.idle_minutes) * MINUTE
                || s.prompted.is_some_and(|at| now - at >= MINUTE)
        }) {
            self.reset();
        }
    }

    pub fn activity(&mut self, now: i64) {
        if !self.prefs.enabled || !self.prefs.valid() {
            return;
        }
        self.expire(now);
        let session = self.session.get_or_insert_with(|| Session {
            last_input: now,
            due: now + i64::from(self.prefs.minutes) * MINUTE,
            prompted: None,
        });
        session.last_input = now;
    }

    /// Only input reaching the deadline qualifies. Idle time alone cannot do so.
    pub fn check(&mut self, now: i64, capturing: bool) -> bool {
        if !capturing {
            self.reset();
        }
        self.expire(now);
        let Some(session) = &mut self.session else {
            return false;
        };
        if session.last_input >= session.due && now - session.last_input >= QUIET {
            session.prompted.get_or_insert(now);
        }
        session.prompted.is_some()
    }

    fn showing(&self) -> bool {
        self.session.as_ref().is_some_and(|s| s.prompted.is_some())
    }

    fn respond(&mut self, now: i64, snooze: bool) {
        if !self.showing() {
            return;
        }
        if snooze && let Some(session) = &mut self.session {
            session.prompted = None;
            session.due = now + 5 * MINUTE;
        } else {
            self.reset();
        }
    }
}

fn create_prompt(app: &AppHandle, settings: &AppSettings) -> tauri::Result<WebviewWindow> {
    let language = match settings.language {
        LanguagePreference::System => "system",
        LanguagePreference::En => "en",
        LanguagePreference::Zh => "zh",
    };
    let theme = match settings.theme {
        ThemePreference::System => "system",
        ThemePreference::Light => "light",
        ThemePreference::Dark => "dark",
    };
    let path = format!("index.html?break=1&language={language}&theme={theme}");
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(path.into()))
        .title("Tactile")
        .inner_size(380.0, 176.0)
        .resizable(false)
        .decorations(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .accept_first_mouse(true)
        .focused(false);
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        builder = builder.position(
            (f64::from(area.position.x) + f64::from(area.size.width)) / scale - 400.0,
            (f64::from(area.position.y) + f64::from(area.size.height)) / scale - 196.0,
        );
    }
    builder.build()
}

/// Webview creation may block on the main event loop. Never hold a lock or
/// stall the hook consumer while creating or closing the prompt.
pub fn sync_prompt(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<RuntimeState>();
        let visible = lock(&state.capture).breaks.showing();
        if let Some(window) = app.get_webview_window(LABEL) {
            if !visible {
                let _ = window.destroy();
            }
        } else if visible {
            let settings = lock(&state.settings).clone();
            match create_prompt(&app, &settings) {
                Ok(window) => {
                    // Pause, deletion or a preference change may race creation.
                    let still_due = lock(&state.capture).breaks.showing();
                    if !still_due {
                        let _ = window.destroy();
                    }
                }
                Err(error) => {
                    lock(&state.capture).breaks.respond(0, false);
                    eprintln!("tactile: break reminder unavailable: {error}");
                }
            }
        }
    });
}

#[tauri::command]
pub fn respond_break(
    window: WebviewWindow,
    state: State<RuntimeState>,
    snooze: bool,
) -> Result<(), String> {
    if window.label() != LABEL {
        return Err("invalid reminder window".into());
    }
    // The worker closes the window on its next tick after this IPC returns.
    lock(&state.capture)
        .breaks
        .respond(Utc::now().timestamp_millis(), snooze);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timer() -> BreakTimer {
        BreakTimer::new(BreakSettings {
            enabled: true,
            ..Default::default()
        })
    }

    fn use_for(timer: &mut BreakTimer, minutes: i64) {
        for minute in 0..=minutes {
            timer.activity(minute * MINUTE);
        }
    }

    #[test]
    fn off_by_default_and_invalid_intervals_do_not_start() {
        for settings in [
            BreakSettings::default(),
            BreakSettings {
                enabled: true,
                minutes: 1,
                idle_minutes: 0,
            },
        ] {
            let mut t = BreakTimer::new(settings);
            use_for(&mut t, 60);
            assert!(t.session.is_none());
        }
    }

    #[test]
    fn idle_time_cannot_complete_a_session_and_prompt_waits_for_quiet() {
        let mut t = timer();
        use_for(&mut t, 44);
        let due = 45 * MINUTE;
        assert!(!t.check(due + QUIET, true));
        t.activity(due + QUIET);
        assert!(!t.check(due + 2 * QUIET - 1, true));
        assert!(t.check(due + 2 * QUIET, true));
        t.activity(due + 3 * QUIET);
        assert!(t.check(due + 3 * QUIET, true));
        assert!(!t.check(due + 2 * QUIET + MINUTE, true));
        assert!(t.session.is_none());
    }

    #[test]
    fn suspension_idle_and_clock_changes_reset_even_without_intermediate_ticks() {
        for now in [0, 50 * MINUTE, 1000 * MINUTE] {
            let mut t = timer();
            use_for(&mut t, 45);
            t.activity(now);
            assert!(!t.check(now + QUIET, true));
        }
        let mut t = timer();
        use_for(&mut t, 45);
        assert!(!t.check(45 * MINUTE + QUIET, false));
        assert!(!t.check(45 * MINUTE + QUIET, true));
    }

    #[test]
    fn snooze_requires_another_five_minutes_of_use_and_skip_restarts() {
        let mut t = timer();
        use_for(&mut t, 45);
        let shown = 45 * MINUTE + QUIET;
        assert!(t.check(shown, true));
        t.respond(shown, true);
        t.activity(shown + MINUTE);
        assert!(!t.check(shown + MINUTE + QUIET, true));
        t.activity(shown + 5 * MINUTE);
        assert!(t.check(shown + 5 * MINUTE + QUIET, true));
        t.respond(shown + 5 * MINUTE + QUIET, false);
        t.activity(shown + 6 * MINUTE);
        assert!(!t.check(shown + 6 * MINUTE + QUIET, true));
    }
}

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::thread::JoinHandle;
use std::time::Duration;
use tactile_core::capture::{CaptureError, CaptureSource};
use tactile_core::models::RawInputEvent;

mod keymap;
#[cfg(target_os = "macos")]
mod macos;
mod rdev_listener;
pub mod secure_input;

const FALLBACK_DISPLAY: (f64, f64) = (1920.0, 1080.0);

/// Even generations accept input, odd ones are paused. A callback samples
/// this once, before mapping its event, so even a fast pause/resume invalidates it.
#[derive(Clone, Default)]
pub struct CaptureGate(Arc<AtomicU64>);

impl CaptureGate {
    /// Invalidate already queued or in-flight input, preserving the pause bit.
    pub fn discard_pending(&self) {
        self.0.fetch_add(2, Ordering::SeqCst);
    }

    pub fn is_paused(&self) -> bool {
        self.0.load(Ordering::SeqCst) & 1 != 0
    }

    pub fn set_paused(&self, paused: bool) -> bool {
        let mut current = self.0.load(Ordering::SeqCst);
        while current & 1 != u64::from(paused) {
            match self.0.compare_exchange_weak(
                current,
                current.wrapping_add(1),
                Ordering::SeqCst,
                Ordering::SeqCst,
            ) {
                Ok(_) => return true,
                Err(actual) => current = actual,
            }
        }
        false
    }
}

/// Validate only after acquiring the same lock used by pause/resume, never
/// while blocking on the channel. A single poll can span multiple generations.
pub struct PendingEvents {
    gate: CaptureGate,
    events: Vec<(u64, RawInputEvent)>,
}

impl PendingEvents {
    pub fn is_empty(&self) -> bool {
        self.events.is_empty()
    }

    pub fn into_current(self) -> impl Iterator<Item = RawInputEvent> {
        let current = self.gate.0.load(Ordering::SeqCst);
        self.events
            .into_iter()
            .filter_map(move |(generation, raw)| {
                (generation == current || matches!(raw, RawInputEvent::HookError { .. }))
                    .then_some(raw)
            })
    }
}

/// Flags shared by the capture owner and every listener thread of one session.
#[derive(Default)]
pub(crate) struct Control {
    pub gate: CaptureGate,
    /// Listeners exit and release their hooks once set.
    pub shutdown: AtomicBool,
}

impl Control {
    pub fn generation(&self) -> Option<u64> {
        let generation = self.gate.0.load(Ordering::SeqCst);
        (generation & 1 == 0 && !self.shutdown.load(Ordering::SeqCst)).then_some(generation)
    }
}

#[derive(Clone)]
pub(crate) struct Shared {
    pub sender: Sender<(u64, RawInputEvent)>,
    pub control: Arc<Control>,
}

impl Shared {
    fn hook_error(&self, message: String) {
        let _ = self.sender.send((0, RawInputEvent::HookError { message }));
    }
}

/// One capture session. `start` installs the OS hooks, `stop` releases them.
/// Pausing keeps the hooks installed and only drops events, so resume is
/// instant and cannot fail.
pub struct PlatformCapture {
    gate: CaptureGate,
    receiver: Option<Receiver<(u64, RawInputEvent)>>,
    control: Option<Arc<Control>>,
    threads: Vec<JoinHandle<()>>,
}

impl PlatformCapture {
    pub fn new() -> Self {
        Self::with_gate(CaptureGate::default())
    }

    pub fn with_gate(gate: CaptureGate) -> Self {
        Self {
            gate,
            receiver: None,
            control: None,
            threads: Vec::new(),
        }
    }

    pub fn is_running(&self) -> bool {
        self.control.is_some()
            && self.threads.iter().all(|thread| !thread.is_finished())
            && rdev_listener::is_alive()
    }

    pub fn set_paused(&mut self, paused: bool) -> Result<(), CaptureError> {
        self.gate.set_paused(paused);
        Ok(())
    }

    pub fn poll_pending(&self, timeout: Duration) -> Result<PendingEvents, CaptureError> {
        let receiver = self.receiver.as_ref().ok_or(CaptureError::Disconnected)?;
        let mut events = Vec::new();
        match receiver.recv_timeout(timeout) {
            Ok(event) => events.push(event),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(CaptureError::Disconnected),
        }
        events.extend(receiver.try_iter());
        Ok(PendingEvents {
            gate: self.gate.clone(),
            events,
        })
    }
}

impl CaptureSource for PlatformCapture {
    fn start(&mut self) -> Result<(), CaptureError> {
        if self.is_running() {
            return Ok(());
        }
        self.stop()?;
        let (sender, receiver) = channel();
        let control = Arc::new(Control {
            gate: self.gate.clone(),
            ..Control::default()
        });
        let shared = Shared {
            sender,
            control: control.clone(),
        };
        self.threads = spawn_listeners(shared)?;
        self.receiver = Some(receiver);
        self.control = Some(control);
        Ok(())
    }

    fn stop(&mut self) -> Result<(), CaptureError> {
        if let Some(control) = self.control.take() {
            control.shutdown.store(true, Ordering::SeqCst);
        }
        rdev_listener::detach();
        // Listener threads notice `shutdown` within one run-loop slice and
        // release their hooks; joining here would block the caller.
        self.threads.clear();
        self.receiver = None;
        Ok(())
    }

    fn poll(&mut self, timeout: Duration) -> Result<Vec<RawInputEvent>, CaptureError> {
        Ok(self.poll_pending(timeout)?.into_current().collect())
    }

    fn permission_granted(&self) -> bool {
        permission_granted()
    }

    fn platform_name(&self) -> &'static str {
        std::env::consts::OS
    }
}

impl Default for PlatformCapture {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for PlatformCapture {
    fn drop(&mut self) {
        let _ = self.stop();
    }
}

#[cfg(target_os = "macos")]
fn spawn_listeners(shared: Shared) -> Result<Vec<JoinHandle<()>>, CaptureError> {
    let spawn = |name: &str, job: Box<dyn FnOnce() + Send>| {
        std::thread::Builder::new()
            .name(name.into())
            .spawn(job)
            .map_err(|error| CaptureError::HookUnavailable(error.to_string()))
    };
    let keyboard = shared.clone();
    let pointer = shared;
    Ok(vec![
        spawn(
            "tactile-keyboard",
            Box::new(move || macos::run_tap(keyboard, macos::KeyboardTap::default())),
        )?,
        spawn(
            "tactile-pointer",
            Box::new(move || macos::run_tap(pointer, macos::PointerTap::default())),
        )?,
    ])
}

#[cfg(not(target_os = "macos"))]
fn spawn_listeners(shared: Shared) -> Result<Vec<JoinHandle<()>>, CaptureError> {
    rdev_listener::attach(shared)?;
    Ok(Vec::new())
}

pub fn main_display_size() -> (f64, f64) {
    #[cfg(target_os = "macos")]
    {
        use objc2_core_graphics::{CGDisplayBounds, CGMainDisplayID};
        let bounds = CGDisplayBounds(CGMainDisplayID());
        if bounds.size.width > 0.0 && bounds.size.height > 0.0 {
            return (bounds.size.width, bounds.size.height);
        }
        FALLBACK_DISPLAY
    }
    #[cfg(not(target_os = "macos"))]
    {
        rdev::display_size()
            .ok()
            .filter(|(width, height)| *width > 0 && *height > 0)
            .map(|(width, height)| (width as f64, height as f64))
            .unwrap_or(FALLBACK_DISPLAY)
    }
}

#[cfg(target_os = "macos")]
#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOHIDCheckAccess(request_type: i32) -> i32;
}

#[cfg(target_os = "macos")]
const IOHID_REQUEST_TYPE_LISTEN_EVENT: i32 = 1;
#[cfg(target_os = "macos")]
const IOHID_ACCESS_TYPE_GRANTED: i32 = 0;

#[cfg(target_os = "macos")]
fn access_type_is_granted(access_type: i32) -> bool {
    access_type == IOHID_ACCESS_TYPE_GRANTED
}

pub fn permission_granted() -> bool {
    #[cfg(target_os = "macos")]
    {
        // SAFETY: IOHIDCheckAccess has no pointer arguments and no state that
        // the caller must retain; the constant is its documented listen type.
        access_type_is_granted(unsafe { IOHIDCheckAccess(IOHID_REQUEST_TYPE_LISTEN_EVENT) })
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

pub fn request_permission() -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2_core_graphics::CGRequestListenEventAccess;
        if permission_granted() {
            return true;
        }
        CGRequestListenEventAccess();
        permission_granted()
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::keymap::rdev_key_code_for_platform;
    use crate::rdev_listener::{map_rdev_event, update_modifiers_for_platform};
    use std::collections::HashSet;
    use std::time::SystemTime;
    use tactile_core::models::ModifierSet;

    fn event(event_type: rdev::EventType) -> rdev::Event {
        rdev::Event {
            time: SystemTime::UNIX_EPOCH,
            name: None,
            event_type,
        }
    }

    #[test]
    fn second_keypress_before_release_is_marked_repeat() {
        let mut modifiers = ModifierSet::default();
        let mut pressed = HashSet::new();
        let mut position = None;
        let press = rdev::EventType::KeyPress(rdev::Key::KeyA);

        assert!(matches!(
            map_rdev_event(event(press), &mut modifiers, &mut pressed, &mut position),
            Some(RawInputEvent::KeyDown {
                is_repeat: false,
                ..
            })
        ));
        assert!(matches!(
            map_rdev_event(event(press), &mut modifiers, &mut pressed, &mut position),
            Some(RawInputEvent::KeyDown {
                is_repeat: true,
                ..
            })
        ));
    }

    #[test]
    fn windows_right_meta_is_a_modifier() {
        let mut modifiers = ModifierSet::default();
        update_modifiers_for_platform(rdev::Key::Unknown(0x5c), true, &mut modifiers, true);
        assert!(modifiers.meta);
        assert_eq!(
            rdev_key_code_for_platform(rdev::Key::Unknown(0x5c), true),
            0xa7
        );
    }

    #[test]
    fn right_meta_unknown_value_is_not_remapped_on_macos() {
        let mut modifiers = ModifierSet::default();
        update_modifiers_for_platform(rdev::Key::Unknown(0x5c), true, &mut modifiers, false);
        assert!(!modifiers.meta);
    }

    #[test]
    fn pause_keeps_session_but_blocks_events() {
        let control = Control::default();
        let old = control.generation().unwrap();
        assert!(control.gate.set_paused(true));
        assert!(!control.gate.set_paused(true));
        assert!(control.generation().is_none());
        assert!(control.gate.set_paused(false));
        assert_ne!(control.generation().unwrap(), old);
        control.shutdown.store(true, Ordering::SeqCst);
        assert!(control.generation().is_none());
    }

    #[test]
    fn pause_discards_in_flight_poll_queue_and_late_callbacks() {
        let control = Control::default();
        let mut capture = PlatformCapture::with_gate(control.gate.clone());
        let (tx, rx) = channel();
        capture.receiver = Some(rx);
        let old = control.generation().unwrap();
        let input = RawInputEvent::Wheel { delta_y: 1.0 };
        tx.send((old, input.clone())).unwrap();
        let in_flight = capture.poll_pending(Duration::ZERO).unwrap();
        tx.send((old, input.clone())).unwrap();
        control.gate.set_paused(true);
        control.gate.set_paused(false);
        assert_eq!(in_flight.into_current().count(), 0);

        // Callback entered before the pause but sent after resume.
        tx.send((old, input.clone())).unwrap();
        tx.send((control.generation().unwrap(), input.clone()))
            .unwrap();
        assert_eq!(capture.poll(Duration::ZERO).unwrap(), vec![input]);
    }

    #[test]
    fn clear_invalidates_old_batches_and_queued_events_without_resuming() {
        let control = Control::default();
        let mut capture = PlatformCapture::with_gate(control.gate.clone());
        let (tx, rx) = channel();
        capture.receiver = Some(rx);
        let old = control.generation().unwrap();
        let input = RawInputEvent::Wheel { delta_y: -1.0 };
        tx.send((old, input.clone())).unwrap();
        let batch = capture.poll_pending(Duration::ZERO).unwrap();
        tx.send((old, input.clone())).unwrap();
        control.gate.discard_pending();
        assert_eq!(batch.into_current().count(), 0);
        tx.send((control.generation().unwrap(), input.clone()))
            .unwrap();
        assert_eq!(capture.poll(Duration::ZERO).unwrap(), vec![input]);
        control.gate.set_paused(true);
        control.gate.discard_pending();
        assert!(control.generation().is_none());
    }

    #[test]
    fn closed_gate_discards_pending_input_but_preserves_hook_errors() {
        let gate = CaptureGate::default();
        let error = RawInputEvent::HookError {
            message: "disconnected".into(),
        };
        let batch = PendingEvents {
            gate: gate.clone(),
            events: vec![(0, RawInputEvent::KeyUp { code: 0x41 }), (0, error.clone())],
        };
        gate.set_paused(true);
        assert_eq!(batch.into_current().collect::<Vec<_>>(), vec![error]);
    }

    #[test]
    fn layout_text_does_not_enter_raw_input() {
        let mut key = event(rdev::EventType::KeyPress(rdev::Key::KeyA));
        key.name = Some("ä".into());
        let raw = map_rdev_event(
            key,
            &mut ModifierSet::default(),
            &mut HashSet::new(),
            &mut None,
        );
        assert!(matches!(
            raw,
            Some(RawInputEvent::KeyDown {
                code: 0x41,
                key: None,
                ..
            })
        ));
    }

    #[test]
    fn stop_without_start_is_harmless() {
        let mut capture = PlatformCapture::new();
        assert!(capture.stop().is_ok());
        assert!(capture.set_paused(true).is_ok());
        assert!(!capture.is_running());
        assert!(matches!(
            capture.poll(Duration::from_millis(1)),
            Err(CaptureError::Disconnected)
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_hid_access_only_grants_granted() {
        assert!(access_type_is_granted(0));
        assert!(!access_type_is_granted(1));
        assert!(!access_type_is_granted(2));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_keycode_maps_to_physical_id() {
        use crate::keymap::rdev_key_code;
        use crate::macos::{modifier_set_from_flags, rdev_key_from_macos_code};
        use objc2_core_graphics::CGEventFlags;

        assert_eq!(
            rdev_key_code(rdev_key_from_macos_code(0)),
            rdev_key_code(rdev::Key::KeyA)
        );
        assert_eq!(
            rdev_key_code(rdev_key_from_macos_code(55)),
            rdev_key_code(rdev::Key::MetaLeft)
        );
        let modifiers = modifier_set_from_flags(
            CGEventFlags::MaskShift | CGEventFlags::MaskCommand | CGEventFlags::MaskAlphaShift,
        );
        assert!(modifiers.shift);
        assert!(modifiers.meta);
        assert!(modifiers.caps_lock);
        assert!(!modifiers.control);
    }
}

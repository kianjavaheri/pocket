#[cfg(target_os = "macos")]
mod macos_zoom {
  use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
  };
  use std::time::{Duration, Instant};

  use objc2_app_kit::NSWindow;
  use objc2_core_foundation::{CGPoint, CGRect, CGSize};

  pub struct ZoomState {
    restore: Mutex<Option<CGRect>>,
  }

  impl Default for ZoomState {
    fn default() -> Self {
      Self {
        restore: Mutex::new(None),
      }
    }
  }

  fn approx_eq(a: CGRect, b: CGRect) -> bool {
    const EPS: f64 = 6.0;
    (a.origin.x - b.origin.x).abs() <= EPS
      && (a.origin.y - b.origin.y).abs() <= EPS
      && (a.size.width - b.size.width).abs() <= EPS
      && (a.size.height - b.size.height).abs() <= EPS
  }

  fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
  }

  /// Smoothly animates between the current frame and the screen's visible frame without entering
  /// AppKit's blocking modal `NSWindow.zoom:` loop, so WKWebView repaints live on every frame.
  pub fn toggle(window: tauri::WebviewWindow, state: &ZoomState) {
    let (tx, rx) = std::sync::mpsc::channel();
    let win_for_read = window.clone();

    if window
      .run_on_main_thread(move || {
        let Ok(raw) = win_for_read.ns_window() else {
          let _ = tx.send(None);
          return;
        };
        let ns_window = unsafe { &*(raw as *const NSWindow) };
        let start = ns_window.frame();
        let visible = ns_window.screen().map(|s| s.visibleFrame());
        let _ = tx.send(visible.map(|v| (start, v)));
      })
      .is_err()
    {
      return;
    }

    let Ok(Some((start, visible))) = rx.recv() else {
      return;
    };

    let target = {
      let mut saved = state.restore.lock().unwrap();
      if approx_eq(start, visible) {
        saved.take().unwrap_or_else(|| {
          let w = 1100.0_f64.min(visible.size.width);
          let h = 800.0_f64.min(visible.size.height);
          CGRect::new(
            CGPoint::new(
              visible.origin.x + (visible.size.width - w) / 2.0,
              visible.origin.y + (visible.size.height - h) / 2.0,
            ),
            CGSize::new(w, h),
          )
        })
      } else {
        *saved = Some(start);
        visible
      }
    };

    if approx_eq(start, target) {
      return;
    }

    // Track generation in a shared atomic inside the managed state pointer? Use a static counter
    // so the animation thread can cancel immediately if the user double-clicks again mid-flight.
    let anim_id = ACTIVE_ANIM.fetch_add(1, Ordering::SeqCst) + 1;
    let pending = Arc::new(AtomicBool::new(false));

    std::thread::spawn(move || {
      let duration = Duration::from_millis(220);
      let step = Duration::from_millis(8);
      let t0 = Instant::now();

      loop {
        if ACTIVE_ANIM.load(Ordering::SeqCst) != anim_id {
          break;
        }
        let p = (t0.elapsed().as_secs_f64() / duration.as_secs_f64()).min(1.0);
        // Smooth ease-out cubic matching native macOS window expansion.
        let eased = 1.0 - (1.0 - p).powi(3);
        let frame = if p >= 1.0 {
          target
        } else {
          CGRect::new(
            CGPoint::new(
              lerp(start.origin.x, target.origin.x, eased),
              lerp(start.origin.y, target.origin.y, eased),
            ),
            CGSize::new(
              lerp(start.size.width, target.size.width, eased),
              lerp(start.size.height, target.size.height, eased),
            ),
          )
        };

        let is_final = p >= 1.0;
        if is_final || !pending.swap(true, Ordering::AcqRel) {
          let w = window.clone();
          let pending_flag = Arc::clone(&pending);
          let _ = window.run_on_main_thread(move || {
            if let Ok(raw) = w.ns_window() {
              let ns_window = unsafe { &*(raw as *const NSWindow) };
              ns_window.setFrame_display(frame, true);
            }
            pending_flag.store(false, Ordering::Release);
          });
        }

        if is_final {
          break;
        }
        std::thread::sleep(step);
      }
    });
  }

  static ACTIVE_ANIM: AtomicU64 = AtomicU64::new(0);
}

#[tauri::command]
fn toggle_zoom_animated(
  window: tauri::WebviewWindow,
  #[cfg(target_os = "macos")] state: tauri::State<'_, macos_zoom::ZoomState>,
) {
  #[cfg(target_os = "macos")]
  {
    macos_zoom::toggle(window, &state);
  }
  #[cfg(not(target_os = "macos"))]
  {
    if window.is_maximized().unwrap_or(false) {
      let _ = window.unmaximize();
    } else {
      let _ = window.maximize();
    }
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    // Read + watch the export folder the user picks (e.g. FL Studio's render folder).
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![toggle_zoom_animated]);

  #[cfg(target_os = "macos")]
  let builder = builder.manage(macos_zoom::ZoomState::default());

  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running Pocket");
}

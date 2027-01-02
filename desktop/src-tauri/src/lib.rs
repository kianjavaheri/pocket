mod files;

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

#[cfg(target_os = "macos")]
use macos_zoom::ZoomState;
/// Nothing to remember off macOS (maximize/unmaximize is native there). Commands can't take
/// cfg-gated arguments, so every platform gets a state type.
#[cfg(not(target_os = "macos"))]
#[derive(Default)]
struct ZoomState;

#[tauri::command]
fn toggle_zoom_animated(window: tauri::WebviewWindow, state: tauri::State<'_, ZoomState>) {
  #[cfg(target_os = "macos")]
  {
    macos_zoom::toggle(window, &state);
  }
  #[cfg(not(target_os = "macos"))]
  {
    let _ = state;
    if window.is_maximized().unwrap_or(false) {
      let _ = window.unmaximize();
    } else {
      let _ = window.maximize();
    }
  }
}

/// What the computer is called, for the list of devices on the others.
/// A notification from the system, for when the window isn't in front.
#[tauri::command]
fn notify(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
  use tauri_plugin_notification::NotificationExt;
  app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}

#[tauri::command]
fn device_name() -> String {
  #[cfg(target_os = "macos")]
  let name = std::process::Command::new("/usr/sbin/scutil")
    .args(["--get", "ComputerName"])
    .output()
    .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    .unwrap_or_default();
  #[cfg(target_os = "windows")]
  let name = std::env::var("COMPUTERNAME").unwrap_or_default();
  #[cfg(not(any(target_os = "macos", target_os = "windows")))]
  let name = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
  name.trim().to_owned()
}

/// App icon choice. The bundle ships the dark tile; "light" swaps in the black-on-white one, and "-mono" has
/// the ball in the color of the ring instead of amber.
#[tauri::command]
fn set_app_icon(window: tauri::WebviewWindow, variant: String) {
  #[cfg(not(target_os = "macos"))]
  use tauri::Manager;
  #[cfg(target_os = "macos")]
  {
    let _ = window.run_on_main_thread(move || macos_icon::apply(&variant));
  }
  #[cfg(not(target_os = "macos"))]
  {
    let bytes: &[u8] = match variant.as_str() {
      "light" => include_bytes!("../icons/variants/win-light.png"),
      "light-mono" => include_bytes!("../icons/variants/win-light-mono.png"),
      "dark-mono" => include_bytes!("../icons/variants/win-dark-mono.png"),
      _ => include_bytes!("../icons/variants/win-dark.png"),
    };
    if let Ok(image) = tauri::image::Image::from_bytes(bytes) {
      if let Some(tray) = window.app_handle().tray_by_id("main") {
        let _ = tray.set_icon(Some(image.clone()));
      }
      let _ = window.set_icon(image);
    }
    #[cfg(windows)]
    {
      let on = window.clone();
      let _ = window.run_on_main_thread(move || {
        if let Err(e) = windows_icon::apply(&on, &variant) {
          log::warn!("app icon: {e}");
        }
      });
    }
  }
}

/// Tauri's `set_icon` only changes the small icon in the title bar. The taskbar shows the window's big
/// one, and for a pinned app the icon of its shortcut; Windows also remembers a shortcut's picture by
/// the name of its file, so an update with a new icon went on showing the old one.
#[cfg(windows)]
mod windows_icon {
  use std::error::Error;
  use std::path::{Path, PathBuf};
  use tauri::Manager;
  use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
  use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile, STGM_READWRITE,
  };
  use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
  use windows::Win32::UI::Shell::{
    FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_RoamingAppData, IShellLinkW, KF_FLAG_DEFAULT, SHCNE_ASSOCCHANGED, SHCNE_UPDATEITEM,
    SHCNF_IDLIST, SHCNF_PATHW, SHChangeNotify, SHGetKnownFolderPath, ShellLink,
  };
  use windows::Win32::UI::WindowsAndMessaging::{
    ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE, LoadImageW, SM_CXICON, SM_CXSMICON, SYSTEM_METRICS_INDEX, SendMessageW, WM_SETICON,
  };
  use windows::core::{GUID, HSTRING, Interface};

  type Outcome<T> = Result<T, Box<dyn Error>>;

  pub fn apply(window: &tauri::WebviewWindow, variant: &str) -> Outcome<()> {
    let bytes: &[u8] = match variant {
      "light" => include_bytes!("../icons/variants/win-light.ico"),
      "light-mono" => include_bytes!("../icons/variants/win-light-mono.ico"),
      "dark-mono" => include_bytes!("../icons/variants/win-dark-mono.ico"),
      _ => include_bytes!("../icons/icon.ico"),
    };
    let file = keep(&window.app_handle().path().app_local_data_dir()?, bytes)?;
    let hwnd = window.hwnd()?;
    for (which, metric) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
      if let Err(e) = set(hwnd, which, metric, &file) {
        log::warn!("window icon: {e}");
      }
    }
    // `tauri dev` has no shortcuts, and mustn't touch the installed app's.
    if !cfg!(debug_assertions) {
      shortcuts(&file)?;
    }
    Ok(())
  }

  /// The icon as a file, named after what's in it: another picture is another file, which Windows hasn't seen.
  fn keep(dir: &Path, bytes: &[u8]) -> Outcome<PathBuf> {
    let hash = bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3));
    let file = dir.join(format!("icon-{hash:016x}.ico"));
    if std::fs::metadata(&file).map(|m| m.len()).ok() != Some(bytes.len() as u64) {
      std::fs::create_dir_all(dir)?;
      std::fs::write(&file, bytes)?;
    }
    Ok(file)
  }

  fn set(hwnd: HWND, which: u32, metric: SYSTEM_METRICS_INDEX, file: &Path) -> Outcome<()> {
    unsafe {
      let size = GetSystemMetricsForDpi(metric, GetDpiForWindow(hwnd));
      let icon = LoadImageW(None, &HSTRING::from(file), IMAGE_ICON, size, size, LR_LOADFROMFILE)?;
      SendMessageW(hwnd, WM_SETICON, Some(WPARAM(which as usize)), Some(LPARAM(icon.0 as isize)));
    }
    Ok(())
  }

  fn folder(id: &GUID) -> Outcome<PathBuf> {
    unsafe {
      let path = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None)?;
      let out = path.to_string();
      CoTaskMemFree(Some(path.0 as *const _));
      Ok(PathBuf::from(out?))
    }
  }

  /// Start menu, desktop and taskbar: those that open this Pocket.
  fn shortcuts(icon: &Path) -> Outcome<()> {
    let exe = std::env::current_exe()?;
    // Already done for this thread, usually; asking again is harmless.
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let mut places = Vec::new();
    if let Ok(programs) = folder(&FOLDERID_Programs) {
      places.push(programs.join("Pocket"));
      places.push(programs);
    }
    places.extend(folder(&FOLDERID_Desktop));
    places.extend(folder(&FOLDERID_RoamingAppData).map(|p| p.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")));
    let mut changed = false;
    for link in places.iter().filter_map(|p| std::fs::read_dir(p).ok()).flatten().flatten().map(|e| e.path()) {
      let named = link.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("pocket"));
      if named && link.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")) {
        // One that can't be changed doesn't keep the others from it.
        match point(&link, &exe, icon) {
          Ok(did) => changed |= did,
          Err(e) => log::warn!("shortcut {}: {e}", link.display()),
        }
      }
    }
    if changed {
      unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
    }
    Ok(())
  }

  /// Whether it had to be changed. Everything else in the shortcut stays as it is.
  fn point(link: &Path, exe: &Path, icon: &Path) -> Outcome<bool> {
    unsafe {
      let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
      let file: IPersistFile = shell.cast()?;
      let name = HSTRING::from(link);
      file.Load(&name, STGM_READWRITE)?;
      let mut buf = [0u16; 1024];
      let mut index = 0;
      shell.GetPath(&mut buf, std::ptr::null_mut(), 0)?;
      if !same(&text(&buf), exe) {
        return Ok(false);
      }
      buf.fill(0);
      shell.GetIconLocation(&mut buf, &mut index)?;
      if same(&text(&buf), icon) {
        return Ok(false);
      }
      shell.SetIconLocation(&HSTRING::from(icon), 0)?;
      file.Save(&name, true)?;
      SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW, Some(name.as_ptr() as *const _), None);
      Ok(true)
    }
  }

  fn text(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|c| *c == 0).unwrap_or(buf.len())])
  }

  fn same(a: &str, b: &Path) -> bool {
    a.to_lowercase() == b.to_string_lossy().trim_start_matches(r"\\?\").to_lowercase()
  }
}

#[cfg(target_os = "macos")]
mod macos_icon {
  use objc2::{AllocAnyThread, MainThreadMarker};
  use objc2_app_kit::{NSApplication, NSImage, NSWorkspace, NSWorkspaceIconCreationOptions};
  use objc2_foundation::{NSData, NSString};

  /// Dock icon while running, plus the bundle's Finder/Dock/Launchpad icon so it sticks when the
  /// app is closed. Dark clears the custom icon, falling back to the bundled one.
  pub fn apply(variant: &str) {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let bytes: Option<&[u8]> = match variant {
      "light" => Some(include_bytes!("../icons/variants/mac-light.png")),
      "light-mono" => Some(include_bytes!("../icons/variants/mac-light-mono.png")),
      "dark-mono" => Some(include_bytes!("../icons/variants/mac-dark-mono.png")),
      _ => None,
    };
    let image = bytes.and_then(|b| NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(b)));
    let app = NSApplication::sharedApplication(mtm);
    unsafe { app.setApplicationIconImage(image.as_deref()) };

    // …/Pocket.app/Contents/MacOS/Pocket → …/Pocket.app (skipped for `tauri dev`).
    let Some(bundle) = std::env::current_exe().ok().and_then(|exe| exe.ancestors().nth(3).map(|p| p.to_path_buf())) else { return };
    if bundle.extension().is_some_and(|e| e == "app") {
      let path = NSString::from_str(&bundle.to_string_lossy());
      NSWorkspace::sharedWorkspace().setIcon_forFile_options(image.as_deref(), &path, NSWorkspaceIconCreationOptions(0));
    }
  }
}

/// Windows 11: paint the native title bar the workspace color so it doesn't sit on top of the app
/// as a lighter gray strip. (Windows 10 ignores these attributes and keeps its dark title bar.)
#[cfg(windows)]
mod windows_titlebar {
  use std::ffi::c_void;

  #[link(name = "dwmapi")]
  unsafe extern "system" {
    fn DwmSetWindowAttribute(hwnd: *mut c_void, attribute: u32, value: *const c_void, size: u32) -> i32;
  }

  const DWMWA_BORDER_COLOR: u32 = 34;
  const DWMWA_CAPTION_COLOR: u32 = 35;
  const DWMWA_TEXT_COLOR: u32 = 36;

  /// COLORREF is 0x00BBGGRR.
  const fn colorref(rgb: u32) -> u32 {
    ((rgb & 0xFF) << 16) | (rgb & 0xFF00) | ((rgb >> 16) & 0xFF)
  }

  pub fn apply(window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    for (attribute, rgb) in [
      (DWMWA_CAPTION_COLOR, 0x040405), // colors.panel (desktop shades in app/src/theme.ts)
      (DWMWA_BORDER_COLOR, 0x232327),  // colors.border
      (DWMWA_TEXT_COLOR, 0x8E8C88),    // colors.textDim
    ] {
      let value = colorref(rgb);
      unsafe {
        DwmSetWindowAttribute(hwnd.0 as *mut c_void, attribute, &value as *const u32 as *const c_void, 4);
      }
    }
  }
}

/// The macOS menu bar, like Tauri's default but ⌘W closes a tab (the page handles it) instead of
/// the window, which would quit Pocket.
#[cfg(target_os = "macos")]
fn mac_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
  use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as P, Submenu};
  let name = app.package_info().name.clone();
  let close_tab = MenuItem::with_id(app, "close_tab", "Close Tab", true, Some("CmdOrCtrl+W"))?;
  Menu::with_items(
    app,
    &[
      &Submenu::with_items(
        app,
        &name,
        true,
        &[
          &P::about(app, None, None)?,
          &P::separator(app)?,
          &P::services(app, None)?,
          &P::separator(app)?,
          &P::hide(app, None)?,
          &P::hide_others(app, None)?,
          &P::show_all(app, None)?,
          &P::separator(app)?,
          &P::quit(app, None)?,
        ],
      )?,
      &Submenu::with_items(app, "File", true, &[&close_tab])?,
      &Submenu::with_items(
        app,
        "Edit",
        true,
        &[
          &P::undo(app, None)?,
          &P::redo(app, None)?,
          &P::separator(app)?,
          &P::cut(app, None)?,
          &P::copy(app, None)?,
          &P::paste(app, None)?,
          &P::select_all(app, None)?,
        ],
      )?,
      &Submenu::with_items(app, "View", true, &[&P::fullscreen(app, None)?])?,
      &Submenu::with_items(app, "Window", true, &[&P::minimize(app, None)?, &P::maximize(app, None)?])?,
    ],
  )
}

/// Opening at login, and staying open with the window closed (so the export folder keeps uploading).
mod background {
  use std::path::PathBuf;
  use std::sync::atomic::{AtomicBool, Ordering};

  use tauri::{AppHandle, Manager, State};
  use tauri_plugin_autostart::ManagerExt;

  /// Passed when the system opens Pocket at login, as opposed to someone opening it.
  pub const AT_LOGIN: &str = "--at-login";

  /// Whether closing the window leaves Pocket running. Kept in a file, not the page's storage:
  /// it's needed before the page has loaded.
  #[derive(Default)]
  pub struct KeepRunning(AtomicBool);

  impl KeepRunning {
    pub fn on(&self) -> bool {
      self.0.load(Ordering::Relaxed)
    }
  }

  fn marker(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join("keep-running"))
  }

  /// At launch: read the setting, and show the window unless Pocket was opened at login to run quietly.
  pub fn start(app: &AppHandle) {
    let keep = marker(app).is_ok_and(|p| p.exists());
    app.state::<KeepRunning>().0.store(keep, Ordering::Relaxed);
    if !(keep && std::env::args().any(|a| a == AT_LOGIN)) {
      show(app);
    }
  }

  pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
      let _ = window.unminimize();
      let _ = window.show();
      let _ = window.set_focus();
    }
  }

  pub fn hide(window: &tauri::Window) {
    // A Mac window hidden while full screen leaves its black space behind: come out of it first.
    #[cfg(target_os = "macos")]
    if window.is_fullscreen().unwrap_or(false) {
      let window = window.clone();
      let _ = window.set_fullscreen(false);
      std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(900));
        let _ = window.hide();
      });
      return;
    }
    let _ = window.hide();
  }

  #[derive(serde::Serialize)]
  #[serde(rename_all = "camelCase")]
  pub struct Settings {
    open_at_login: bool,
    keep_running: bool,
  }

  #[tauri::command]
  pub fn background_settings(app: AppHandle, keep: State<'_, KeepRunning>) -> Result<Settings, String> {
    Ok(Settings {
      open_at_login: app.autolaunch().is_enabled().map_err(|e| e.to_string())?,
      keep_running: keep.on(),
    })
  }

  #[tauri::command]
  pub fn set_open_at_login(app: AppHandle, on: bool) -> Result<(), String> {
    let login = app.autolaunch();
    if on { login.enable() } else { login.disable() }.map_err(|e| e.to_string())
  }

  #[tauri::command]
  pub fn set_keep_running(app: AppHandle, keep: State<'_, KeepRunning>, on: bool) -> Result<(), String> {
    let file = marker(&app)?;
    if on {
      if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
      }
      std::fs::write(&file, "").map_err(|e| e.to_string())?;
    } else if file.exists() {
      std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    }
    keep.0.store(on, Ordering::Relaxed);
    #[cfg(not(target_os = "macos"))]
    if let Some(tray) = app.tray_by_id("main") {
      let _ = tray.set_visible(on);
    }
    Ok(())
  }

  /// The way back in (and out) once the window is closed. Macs have the Dock icon for that.
  #[cfg(not(target_os = "macos"))]
  pub fn add_tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, "tray_open", "Open Pocket", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray_quit", "Quit Pocket", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
      .tooltip("Pocket")
      .menu(&Menu::with_items(app, &[&open, &quit])?)
      .show_menu_on_left_click(false)
      .on_menu_event(|app, event| match event.id().as_ref() {
        "tray_open" => show(app),
        "tray_quit" => app.exit(0),
        _ => {}
      })
      .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
          show(tray.app_handle());
        }
      });
    if let Some(icon) = app.default_window_icon() {
      tray = tray.icon(icon.clone());
    }
    tray.build(app)?.set_visible(app.state::<KeepRunning>().on())
  }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let mut builder = tauri::Builder::default();
  // Opening Pocket again while it runs with its window closed brings that one back, instead of
  // starting a second that would upload everything twice. (Not for `tauri dev`, which has to run
  // beside the installed app.) Has to be the first plugin.
  if !cfg!(debug_assertions) {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
      if !args.iter().any(|a| a == background::AT_LOGIN) {
        background::show(app);
      }
    }));
  }
  let builder = builder
    .plugin(tauri_plugin_autostart::Builder::new().app_name("Pocket").arg(background::AT_LOGIN).build())
    // Read + watch the export folder the user picks (e.g. FL Studio's render folder).
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_notification::init())
    .invoke_handler(tauri::generate_handler![
      toggle_zoom_animated,
      set_app_icon,
      device_name,
      notify,
      background::background_settings,
      background::set_open_at_login,
      background::set_keep_running,
      files::scan_folder,
      files::move_path,
      files::make_folder,
      files::move_to_trash,
      files::reveal,
      files::same_files,
      files::set_file_date,
      files::open_link
    ])
    .manage(ZoomState::default())
    .manage(background::KeepRunning::default())
    .on_window_event(|window, event| {
      if let tauri::WindowEvent::CloseRequested { api, .. } = event {
        if tauri::Manager::state::<background::KeepRunning>(window).on() {
          api.prevent_close();
          background::hide(window);
        }
      }
    });

  #[cfg(target_os = "macos")]
  let builder = builder.menu(mac_menu).on_menu_event(|app, event| {
    if event.id().as_ref() == "close_tab" {
      if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        let _ = window.eval("window.dispatchEvent(new Event('pocket:close-tab'))");
      }
    }
  });

  builder
    .setup(|app| {
      #[cfg(windows)]
      if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
        windows_titlebar::apply(&window);
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      background::start(app.handle());
      #[cfg(not(target_os = "macos"))]
      background::add_tray(app.handle())?;
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while running Pocket")
    .run(|_app, _event| {
      // Clicking the Dock icon with the window closed.
      #[cfg(target_os = "macos")]
      if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = _event {
        background::show(_app);
      }
    });
}

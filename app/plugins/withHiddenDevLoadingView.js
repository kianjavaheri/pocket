// Hides React Native's "Downloading 100%…" / "Refreshing…" banner that Debug builds draw over the
// status bar while Metro sends the bundle. Release builds never show it; this just keeps Debug
// looking like the real app. Errors still surface through LogBox.
const { withAppDelegate } = require('expo/config-plugins');

const LINE = 'RCTDevLoadingViewSetEnabled(false)';

module.exports = function withHiddenDevLoadingView(config) {
  return withAppDelegate(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (cfg.modResults.language !== 'swift' || src.includes(LINE)) return cfg;
    const anchor = 'return super.application(application, didFinishLaunchingWithOptions: launchOptions)';
    if (!src.includes(anchor)) throw new Error('withHiddenDevLoadingView: AppDelegate anchor not found');
    cfg.modResults.contents = src.replace(anchor, `#if DEBUG\n    ${LINE}\n#endif\n    ${anchor}`);
    return cfg;
  });
};

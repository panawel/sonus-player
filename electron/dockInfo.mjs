// What is in the Mac's Dock, as far as an app may know without asking for a permission: its own
// settings, and which apps are open. { kept: [{ id, type }], folders, recent, showRecent, running }, or null.
import { execFile } from 'child_process';

const SCRIPT = `ObjC.import('AppKit');
const d = ObjC.deepUnwrap($.NSUserDefaults.standardUserDefaults.persistentDomainForName('com.apple.dock')) || {};
const tiles = (k) => (d[k] || []).map((t) => ({ id: (t['tile-data'] || {})['bundle-identifier'] || null, type: t['tile-type'] || null }));
JSON.stringify({
  kept: tiles('persistent-apps'), folders: tiles('persistent-others').length, recent: tiles('recent-apps').map((t) => t.id),
  showRecent: d['show-recents'] === undefined || !!d['show-recents'],
  running: ObjC.unwrap($.NSWorkspace.sharedWorkspace.runningApplications).filter((a) => Number(a.activationPolicy) === 0).map((a) => ObjC.unwrap(a.bundleIdentifier)),
});`;

export function readDock() {
  if (process.platform !== 'darwin') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], { timeout: 2000 }, (err, out) => {
      try { resolve(err ? null : JSON.parse(out)); } catch { resolve(null); }
    });
  });
}

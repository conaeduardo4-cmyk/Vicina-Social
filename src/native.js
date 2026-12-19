// Integrazioni con il telefono: tasto indietro, posizione, condivisione, Liquid Glass su iPhone, aggiornamenti su Android.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import { IOS, ANDROID } from './compat.js';

export const NATIVE = Capacitor.isNativePlatform();
export const GN = NATIVE && IOS ? registerPlugin('SocialNative') : null;
const Apk = NATIVE && ANDROID ? registerPlugin('ApkUpdater') : null;
export const VERSION = import.meta.env.VITE_APP_VERSION || '1.0.0';
const REPO = 'conaeduardo4-cmyk/Vicina-Social';

/* ---------- le altre app della famiglia: Vicina e Vicina Extra ---------- */
export const APPS = {
  vicina: { name: 'Vicina', pkg: 'it.vicina.app', scheme: 'vicina://', apk: 'https://github.com/conaeduardo4-cmyk/vicina-app/releases/latest/download/Vicina.apk', web: 'https://vicina.netlify.app' },
  extra: { name: 'Vicina Extra', pkg: 'it.vicina.extra', scheme: 'vicinaextra://', apk: 'https://github.com/conaeduardo4-cmyk/vicina-extra/releases/latest/download/VicinaExtra.apk', web: 'https://vicina.netlify.app/extra' }
};
let Launcher = null;
// un plugin di Capacitor non va restituito da una funzione async: lo si carica e poi si usa la variabile
const loadLauncher = async () => { if (!Launcher && NATIVE) { const m = await import('@capacitor/app-launcher'); Launcher = m.AppLauncher; } };
export async function appInstalled(k) {
  if (!NATIVE) return false;
  try { await loadLauncher(); return !!(await Launcher.canOpenUrl({ url: IOS ? APPS[k].scheme : APPS[k].pkg })).value; } catch { return false; }
}
export async function openApp(k, path = '') {
  if (!NATIVE) return false;
  try { await loadLauncher(); const r = await Launcher.openUrl({ url: APPS[k].scheme + path }); return !(r && r.completed === false); } catch { return false; }
}
export async function openWeb(url) {
  try { await loadLauncher(); if (Launcher) { await Launcher.openUrl({ url }); return; } } catch { /* */ }
  window.open(url, '_blank');
}
export async function installApp(k, onProgress) {
  if (!Apk) { await openWeb(APPS[k].web); return 'web'; }
  const info = await Apk.info().catch(() => ({ canInstall: true }));
  if (info.canInstall === false) { await Apk.openInstallSettings().catch(() => {}); return 'settings'; }
  const h = await Apk.addListener('progress', e => onProgress?.(e.percent));
  try { await Apk.downloadAndInstall({ url: APPS[k].apk, name: k + '.apk' }); return 'ok'; }
  finally { h.remove(); }
}
// link in arrivo vicinasocial://… (per «Accedi con Vicina»)
export function onUrl(cb) {
  if (!NATIVE) return;
  App.addListener('appUrlOpen', e => cb(e.url));
  App.getLaunchUrl().then(r => r?.url && cb(r.url)).catch(() => {});
}

export function onBack(cb) { if (NATIVE) App.addListener('backButton', () => { if (!cb()) App.exitApp(); }); }
export function onResume(cb) { if (NATIVE) App.addListener('appStateChange', s => { if (s.isActive) cb(); }); else document.addEventListener('visibilitychange', () => { if (!document.hidden) cb(); }); }

export async function position(ask = true) {
  try {
    if (NATIVE) {
      let p = await Geolocation.checkPermissions().catch(() => null);
      if (p?.location !== 'granted' && ask) p = await Geolocation.requestPermissions().catch(() => null);
      if (p && p.location !== 'granted' && p.coarseLocation !== 'granted') return null;
      const r = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
      return { lat: r.coords.latitude, lng: r.coords.longitude, acc: r.coords.accuracy };
    }
    return await new Promise(ok => navigator.geolocation ? navigator.geolocation.getCurrentPosition(r => ok({ lat: r.coords.latitude, lng: r.coords.longitude, acc: r.coords.accuracy }), () => ok(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 }) : ok(null));
  } catch { return null; }
}

export async function share(text) {
  try { if (NATIVE) { await Share.share({ text }); return true; } if (navigator.share) { await navigator.share({ text }); return true; } } catch { /* annullato */ }
  return false;
}

// Android: nuova versione pubblicata nelle Releases di GitHub → si scarica e si installa sopra (stessa chiave di firma)
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
export async function checkUpdate() {
  if (!Apk) return null;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return null;
    const j = await r.json(); const v = String(j.tag_name || '').replace(/^v/, '');
    const a = (j.assets || []).find(x => x.name === 'VicinaSocial.apk');
    return v && a && newer(v, VERSION) ? { version: v, url: a.browser_download_url, notes: j.body || '' } : null;
  } catch { return null; }
}
export async function installUpdate(url, onProgress) {
  const info = await Apk.info().catch(() => ({ canInstall: true }));
  if (info.canInstall === false) { await Apk.openInstallSettings().catch(() => {}); return 'settings'; }
  const h = await Apk.addListener('progress', e => onProgress?.(e.percent));
  try { await Apk.downloadAndInstall({ url, name: 'vicina-social-update.apk' }); return 'ok'; }
  finally { h.remove(); }
}

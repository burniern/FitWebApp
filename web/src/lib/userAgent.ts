import i18n from '../i18n';

/** Description lisible d'un user-agent (« Safari sur iPhone », « Chrome sur Mac »…) pour la liste des sessions. */

function browserOf(ua: string): string | null {
  if (/FitWebApp|curl|node/i.test(ua) && !/Mozilla/.test(ua)) return null;
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/CriOS\/|Chrome\/|Chromium\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'Safari';
  // PWA installée sur iOS : WebKit sans « Safari/ » ni « Version/ ».
  if (/AppleWebKit\//.test(ua) && /iPhone|iPad|iPod/.test(ua)) return i18n.t('auth:device.installedApp');
  if (/AppleWebKit\//.test(ua)) return 'Safari';
  return null;
}

function deviceOf(ua: string): string | null {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPod/.test(ua)) return 'iPod';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? i18n.t('auth:device.androidPhone') : i18n.t('auth:device.androidTablet');
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Linux/.test(ua)) return 'Linux';
  return null;
}

export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua || !ua.trim()) return i18n.t('auth:device.unknown');
  const browser = browserOf(ua);
  const device = deviceOf(ua);
  if (browser && device) return i18n.t('auth:device.browserOn', { browser, device });
  if (browser) return browser;
  if (device) return device;
  return i18n.t('auth:device.unknown');
}

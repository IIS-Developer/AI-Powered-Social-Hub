/**
 * Parse a human-friendly "<Browser> on <OS>" device label from a User-Agent string.
 * Checks mobile OS tokens (iOS, Android) BEFORE desktop OS tokens (macOS, Linux)
 * so Android devices (whose UA contains "Linux; Android ...") never report as Linux
 * and iOS devices never report as macOS.
 *
 * @param {string|null|undefined} userAgent
 * @param {string|null|undefined} fallbackDeviceName
 * @returns {string}
 */
export function parseDeviceNameFromUserAgent(userAgent, fallbackDeviceName = null) {
  const ua = String(userAgent || '').trim();
  if (!ua) {
    return String(fallbackDeviceName || '').trim() || 'Web Browser';
  }

  let os = null;
  if (/\b(iPhone|iPad|iPod|iOS)\b/i.test(ua)) {
    os = 'iOS';
  } else if (/\bAndroid\b/i.test(ua)) {
    os = 'Android';
  } else if (/\bWindows\b/i.test(ua)) {
    os = 'Windows';
  } else if (/\b(Macintosh|Mac OS X|Mac_PowerPC)\b/i.test(ua)) {
    os = 'macOS';
  } else if (/\bLinux\b/i.test(ua)) {
    os = 'Linux';
  }

  let browser = 'Browser';
  if (/\b(Edg|EdgA|EdgiOS)\//i.test(ua)) {
    browser = 'Edge';
  } else if (/\b(OPR|Opera)\//i.test(ua)) {
    browser = 'Opera';
  } else if (/\bSamsungBrowser\//i.test(ua)) {
    browser = 'Samsung Internet';
  } else if (/\b(Chrome|CriOS)\//i.test(ua)) {
    browser = 'Chrome';
  } else if (/\b(Firefox|FxiOS)\//i.test(ua)) {
    browser = 'Firefox';
  } else if (/\bSafari\//i.test(ua)) {
    browser = 'Safari';
  }

  if (os) {
    return `${browser} on ${os}`;
  }
  return String(fallbackDeviceName || '').trim() || browser;
}

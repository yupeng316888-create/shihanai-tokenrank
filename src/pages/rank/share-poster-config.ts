export const SHARE_POSTER_QR_CONFIG = {
  displaySize: 112,
  renderSize: 224,
  level: 'L',
  background: '#ffffff',
  foreground: '#000000',
  includeMargin: true,
} as const;

export const compactShareQrUrl = (value: string): string => {
  try {
    const url = new URL(value);
    url.searchParams.delete('from');
    url.searchParams.delete('ref');
    return url.toString();
  } catch {
    return value;
  }
};

export const buildDirectQrUrl = (value: string): string => compactShareQrUrl(value);

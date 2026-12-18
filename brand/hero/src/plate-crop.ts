/** Native wide 21:9 key-art plate dimensions in pixels. */
export const art = { width: 2400, height: 1028, pad: 0 } as const;

/** Horizontal slice preserved for narrow viewports (<= 960px), keeping the blazing sun, crystal crown, eclipse, and mirror reflection framed with parallax margin. */
export const phoneCrop = { x: 420, width: 1560 } as const;

/** Media query selecting the cropped phone still plate. */
export const phoneMedia = '(max-width: 960px)';

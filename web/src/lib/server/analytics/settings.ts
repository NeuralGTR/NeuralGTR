import "server-only";

/**
 * `NEURALGTR_ANALYTICS`: on unless `off` (docs/product/analytics.md#running-it). A self-hosted copy that doesn't want
 * the table can turn collection off; the console's section then says so. The desktop app's own server never collects.
 */
export const analyticsEnabled = (raw = process.env.NEURALGTR_ANALYTICS) => raw?.trim().toLowerCase() !== "off";

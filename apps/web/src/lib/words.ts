export { categoryNames, explainPermissions, platformNames } from "@xrpc/schema";

export const formatBytes = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

export const formatDate = (date: string) =>
  new Date(date).toLocaleDateString("en", { dateStyle: "long", timeZone: "UTC" });

export const SITE = "https://xrpc.niessen.dev";
export const REPO = "https://github.com/DavidNiessen/xrpc";
export const RELEASES = `${REPO}/releases`;
export const EDIT = `${REPO}/edit/main/apps/web/src/content/docs`;

export const navigation = [
  { label: "Marketplace", href: "/marketplace/" },
  { label: "Docs", href: "/docs/" },
  { label: "Download", href: "/download/" },
] as const;

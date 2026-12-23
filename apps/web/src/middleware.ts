import { defineMiddleware } from "astro:middleware";
import { SITE } from "~/lib/site";

/** Makes example pictures relative, so that they load in local builds as well. */
export const onRequest = defineMiddleware(async (_, next) => {
  const response = await next();
  if (!response.headers.get("content-type")?.includes("text/html")) return response;
  const html = await response.text();
  return new Response(html.replaceAll(`="${SITE}/examples/`, '="/examples/'), response);
});

import { definePlugin, type PluginContext } from "@xrpc/sdk";
import { describeEntity, type EntityState, isMissing } from "./entity";

interface Settings {
  server: string;
  token: string;
  entity: string;
  name: string;
  attribute: string;
  onlyWhile: string[];
  second: boolean;
  entity2: string;
  name2: string;
  attribute2: string;
  decimals: number | null;
  timer: boolean;
}

/** Accepts "homeassistant.local", "192.168.1.5:8123" and a copied browser address. */
export function readServer(text: string): string {
  const match = /^(https?:\/\/)?([^/?#\s]+)/i.exec(text.trim());
  if (!match) throw new Error("The address of Home Assistant is not valid.");
  const [, scheme, host = ""] = match;
  if (scheme) return `${scheme.toLowerCase()}${host}`;
  return `http://${host}${/:\d+$/.test(host) ? "" : ":8123"}`;
}

/** The entity, or `null` while it is out of reach although it was there before. */
async function read(
  ctx: PluginContext<Settings>,
  slot: "main" | "second",
  entity: string,
): Promise<EntityState | null> {
  const server = readServer(ctx.settings.server);
  const id = entity.trim().toLowerCase();
  if (!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) {
    throw new Error(`"${entity}" is not an entity ID. It looks like sensor.living_room.`);
  }
  const address = `${server}/api/states/${id}`;
  const seenBefore = (await ctx.storage.get<string>(slot)) === address;

  let response: Awaited<ReturnType<typeof ctx.http.fetch>>;
  try {
    response = await ctx.http.fetch(address, {
      headers: { authorization: `Bearer ${ctx.settings.token.trim()}` },
    });
  } catch (error) {
    if (String(error).includes("permission")) throw error;
    // A laptop away from home is normal, a wrong address during setup is not.
    if (!seenBefore) {
      throw new Error(
        `Home Assistant cannot be reached at ${server}. The address usually ends in :8123, and this computer has to be in the same network.`,
      );
    }
    ctx.log.warn("Home Assistant cannot be reached.", error);
    return null;
  }
  if (response.status === 401) {
    throw new Error(
      "Home Assistant does not accept the token. Create a new one in your profile, under Security.",
    );
  }
  if (response.status === 403) {
    throw new Error("Home Assistant blocks this computer. Look for a ban in ip_bans.yaml.");
  }
  if (response.status >= 500 && seenBefore) {
    ctx.log.warn(`Home Assistant is not ready (status ${response.status}).`);
    return null;
  }
  let body: Partial<EntityState> & { message?: string } = {};
  try {
    body = response.json();
  } catch {
    // Not JSON, so this is some other server.
  }
  if (response.status === 404 && body?.message) {
    // Entities are missing for a while when Home Assistant restarts.
    if (seenBefore) return null;
    throw new Error(`Home Assistant has no entity called ${id}.`);
  }
  if (!response.ok || typeof body?.state !== "string") {
    throw new Error(
      `${server} answers, but not like Home Assistant (status ${response.status}). Check the address.`,
    );
  }
  if (!seenBefore) await ctx.storage.set(slot, address);
  return { entity_id: id, state: body.state, last_changed: "", attributes: {}, ...body };
}

export default definePlugin<Settings>({
  async update(ctx) {
    const { settings } = ctx;
    const { decimals } = settings;
    const main = await read(ctx, "main", settings.entity);
    if (!main || isMissing(main.state)) return null;
    const first = describeEntity(main, {
      name: settings.name,
      attribute: settings.attribute,
      decimals,
    });
    const wanted = settings.onlyWhile.map((state) => state.trim().toLowerCase()).filter(Boolean);
    const states = [first.rawState.toLowerCase(), first.state.toLowerCase()];
    if (wanted.length && !wanted.some((state) => states.includes(state))) return null;

    const other =
      settings.second && settings.entity2.trim()
        ? await read(ctx, "second", settings.entity2)
        : null;
    const second =
      other && !isMissing(other.state)
        ? describeEntity(other, {
            name: settings.name2,
            attribute: settings.attribute2,
            decimals,
          })
        : null;
    return {
      variables: {
        name: first.name,
        value: first.value,
        state: first.state,
        rawState: first.rawState,
        unit: first.unit,
        attribute: first.attribute,
        emoji: first.emoji,
        image: first.image,
        name2: second?.name,
        value2: second?.value,
        state2: second?.state,
        rawState2: second?.rawState,
        unit2: second?.unit,
        attribute2: second?.attribute,
        emoji2: second?.emoji,
        image2: second?.image,
        changedAt: settings.timer ? first.changedAt : null,
      },
    };
  },
});

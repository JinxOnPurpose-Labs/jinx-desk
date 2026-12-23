import {
  Client,
  Command,
  Button,
  Row,
  ButtonStyle,
  Embed,
  type CommandInteraction,
  type ButtonInteraction,
  type CommandOptions,
  type ComponentData,
  type MessagePayloadObject,
} from "@buape/carbon";
import {
  ApplicationCommandOptionType as O,
  InteractionContextType,
  ApplicationIntegrationType,
} from "discord-api-types/v10";
import {
  type Store,
  Projects,
  Serial,
  DeskError,
  PROJECTS,
  type ProjectKey,
  SCOPE,
  allowed,
  safe,
  timestamp,
  type Poll,
} from "./core";
export type Config = {
  applicationId: string;
  publicKey: string;
  token: string;
  baseUrl: string;
  profile?: "serverless" | "persistent";
};
export class DeskClient extends Client {
  verify(request: Request) {
    return this.validateDiscordRequest(request);
  }
}
const clean = { parse: [] as never[], repliedUser: false };
const pollParser = (id: string) => {
  const m = /^desk:poll=([a-f0-9]{32});choice=(close|[0-4])$/.exec(id);
  return {
    key: "desk",
    data: { poll: m?.[1] ?? "", choice: m?.[2] === "close" ? "close" : Number(m?.[2] ?? NaN) },
  };
};
function payload(content: string, ephemeral = true): MessagePayloadObject {
  return { content: content.slice(0, 1950), ephemeral, allowedMentions: clean };
}
function str(
  name: string,
  description: string,
  required = false,
  choices?: { name: string; value: string }[],
): any {
  return { type: O.String, name, description, required, ...(choices ? { choices } : {}) };
}
function num(name: string, description: string, min = 1, max = 168): any {
  return { type: O.Integer, name, description, min_value: min, max_value: max };
}
class Action extends Command {
  defer = true;
  ephemeral = true;
  guildIds = [SCOPE.guild];
  contexts = [InteractionContextType.Guild];
  integrationTypes = [ApplicationIntegrationType.GuildInstall];
  constructor(
    public name: string,
    public description: string,
    public options: CommandOptions,
    private fn: (i: CommandInteraction) => Promise<void>,
    private app: string,
  ) {
    super();
  }
  serialize() {
    const data = super.serialize();
    delete data.integration_types;
    delete data.contexts;
    return data;
  }
  async preCheck(i: CommandInteraction) {
    return allowed(i.rawData, this.app);
  }
  async run(i: CommandInteraction) {
    let attempted = false;
    const reply = i.reply.bind(i);
    i.reply = (...args) => {
      attempted = true;
      return reply(...args);
    };
    try {
      await this.fn(i);
    } catch (error) {
      if (attempted) {
        console.error("Response outcome uncertain; no retry.");
        return;
      }
      const message =
        error instanceof DeskError ? error.message : "Request failed; details withheld.";
      await i.reply(payload(safe(message, 250)));
    }
  }
}
export function makeBot(config: Config, store: Store, projects = new Projects()) {
  const serial = new Serial();
  function pollPayload(p: Poll): MessagePayloadObject {
    const closed = !!p.closed || Date.now() >= p.expires,
      counts = store.counts(p.id);
    const buttons = p.choices.map(
      (choice, n) => new PollButton(`desk:poll=${p.id};choice=${n}`, String(n + 1), closed),
    );
    return {
      ...payload(
        `**${safe(p.title, 180)}**\n${p.choices.map((c, n) => `${n + 1}. ${safe(c, 70)}: **${counts[n]}**`).join("\n")}\n${closed ? "Closed" : "Closes <t:" + Math.floor(p.expires / 1000) + ":R>"}\nPoll ID: \`${p.id}\``,
        false,
      ),
      components: [
        new Row(buttons),
        new Row([new PollButton(`desk:poll=${p.id};choice=close`, "Close poll", closed)]),
      ],
    };
  }
  class PollButton extends Button {
    style = ButtonStyle.Secondary;
    defer = false;
    ephemeral = false;
    customIdParser = pollParser;
    constructor(
      public customId: string,
      public label: string,
      disabled = false,
    ) {
      super();
      this.disabled = disabled;
    }
    async preCheck(i: ButtonInteraction) {
      return allowed(i.rawData, config.applicationId);
    }
    async run(i: ButtonInteraction, data: ComponentData) {
      const id = typeof data.poll === "string" ? data.poll : "";
      const choice =
        data.choice === "close" ? null : typeof data.choice === "number" ? data.choice : NaN;
      if (!/^[a-f0-9]{32}$/.test(id)) {
        await i.reply(payload("Invalid poll control."));
        return;
      }
      await serial.run(id, async () => {
        let attempted = false;
        try {
          const p = store.act(id, choice, i.rawData, config.applicationId);
          attempted = true;
          await i.update(pollPayload(p));
        } catch (error) {
          if (attempted) {
            console.error("Poll update outcome uncertain; no retry.");
            return;
          }
          await i.reply(
            payload(
              safe(
                error instanceof DeskError
                  ? error.message
                  : "Poll action failed; details withheld.",
                180,
              ),
            ),
          );
        }
      });
    }
  }
  const commands: Action[] = [];
  commands.push(
    new Action(
      "desk",
      "Jinx Desk help and privacy boundaries",
      [],
      async (i) => {
        await i.reply(
          payload(
            "**Jinx Desk**\n/poll, /poll-status, /time, /links, /project\nOwner-only in this channel. No message monitoring, AI fees, GitHub writes, deployments or role/admin controls. Saved links are separate from personal Reading List.",
          ),
        );
      },
      config.applicationId,
    ),
  );
  const poll = new Action(
    "poll",
    "Create a button poll in this approved channel",
    [
      str("question", "Question, maximum180characters", true),
      str("choices", "2 to5 choices separated by |", true),
      num("hours", "Duration in hours"),
    ],
    async (i) => {
      const p = store.createPoll(
        i.options.getString("question", true),
        i.options.getString("choices", true).split("|"),
        i.options.getInteger("hours") ?? 24,
      );
      const message = await i.reply(pollPayload(p));
      store.bind(p.id, message.id);
    },
    config.applicationId,
  );
  poll.ephemeral = false;
  commands.push(poll);
  commands.push(
    new Action(
      "poll-status",
      "Read counts for one stored poll",
      [str("id", "Poll ID", true)],
      async (i) => {
        const p = store.poll(i.options.getString("id", true));
        await i.reply({ ...pollPayload(p), ephemeral: true, components: [] });
      },
      config.applicationId,
    ),
  );
  commands.push(
    new Action(
      "time",
      "Convert explicit-offset ISO time to fixedEST and Discord timestamps",
      [str("when", "Example 2026-12-22T18:00:00-05:00", true)],
      async (i) => {
        await i.reply(payload(timestamp(i.options.getString("when", true))));
      },
      config.applicationId,
    ),
  );
  commands.push(
    new Action(
      "links",
      "Explicitly save/list/get/remove public links in this separate queue",
      [
        str(
          "action",
          "Action",
          true,
          ["add", "list", "get", "remove"].map((x) => ({ name: x, value: x })),
        ),
        str("url", "Public HTTPS URL"),
        str("title", "Short public label"),
        num("id", "Saved link ID", 1, 2147483647),
      ],
      async (i) => {
        const action = i.options.getString("action", true),
          id = i.options.getInteger("id");
        if (action === "add") {
          const r = store.addLink(
            i.options.getString("url", true),
            i.options.getString("title", true),
          );
          await i.reply(payload(`Link #${r.id} ${r.created ? "saved" : "already saved"}.`));
          return;
        }
        if (action === "list") {
          let out = "**Saved public links (latest8)**";
          for (const x of store.links()) {
            const line = `\n#${x.id} ${safe(x.title, 100)} (${safe(new URL(x.url).hostname, 100)})`;
            if (out.length + line.length > 1800) break;
            out += line;
          }
          await i.reply(payload(out + "\nUse get with its ID for the full URL."));
          return;
        }
        if (action === "get") {
          const x = store.db
            .query("SELECT title,url FROM links WHERE id=? AND owner=? AND guild=? AND channel=?")
            .get(id ?? 0, SCOPE.owner, SCOPE.guild, SCOPE.channel) as any;
          if (!x) throw new DeskError("Link not found");
          await i.reply(payload(`${safe(x.title, 120)}\n<${x.url}>`));
          return;
        }
        if (action === "remove") {
          if (!id) throw new DeskError("Link ID required");
          await i.reply(payload(store.removeLink(id) ? "Link removed." : "Link not found."));
          return;
        }
        throw new DeskError("Unknown link action");
      },
      config.applicationId,
    ),
  );
  commands.push(
    new Action(
      "project",
      "Read-only public project cards, issues/PRs, CI and releases",
      [
        str("name", "Approved public project", true, [
          { name: "PLU Hub", value: "plu" },
          { name: "Pocket Wild", value: "wild" },
          { name: "Jinx Hub / Lab", value: "hub" },
        ]),
        str(
          "action",
          "Read-only view",
          false,
          ["overview", "issues", "prs", "checks", "release", "lookup"].map((x) => ({
            name: x,
            value: x,
          })),
        ),
        num("number", "Issue or PR number", 1, 2147483647),
      ],
      async (i) => {
        const name = i.options.getString("name", true);
        const description = await projects.view(
          name,
          i.options.getString("action") ?? "overview",
          i.options.getInteger("number"),
        );
        const p = PROJECTS[name as ProjectKey];
        await i.reply({
          ...payload(""),
          embeds: [new Embed({ title: p.name, url: p.site, description, color: 0x9b59b6 })],
        });
      },
      config.applicationId,
    ),
  );
  const noop = () => {};
  const client = new DeskClient(
    {
      baseUrl: config.baseUrl,
      publicKey: config.publicKey,
      token: config.token,
      autoDeploy: false,
      disableDeployRoute: true,
      disableEventsRoute: true,
      runtimeProfile: config.profile ?? "serverless",
      requestOptions: { queueRequests: false, timeout: 5000 },
      logger: {
        debug: noop,
        info: noop,
        warn: noop,
        error: () => console.error("Carbon operation failed; payload withheld."),
      },
    },
    { commands, components: [new PollButton("desk:poll=placeholder;choice=0", "Vote")] },
  );
  if (client.clientId !== config.applicationId)
    throw new Error("Bot credential/application identity mismatch");
  store.bindApplication(config.applicationId);
  return { client, commands, serial };
}

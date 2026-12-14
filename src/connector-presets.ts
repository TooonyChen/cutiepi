// The small catalogue the app offers under "add connector". Data only: a preset fills in the
// form, and the connector it makes is an ordinary remote connector. No provider gets a code path
// of its own. Only what was confirmed in the provider's own documentation is filled in; see
// docs/api.md ("Presets") for where each value comes from. No Pi imports here.

export interface ConnectorPreset {
	id: string;
	title: string;
	description: string;
	/** The preset to choose first among those of one service. */
	recommended: boolean;
	/** Whether the server offers tools that send messages to other people. */
	canSend: boolean;
	/** The connector the form starts from: the body of POST /api/v1/connectors, before the person's own values. */
	connector: {
		name: string;
		title: string;
		kind: "remote";
		url: string;
		oauth?: { scope?: string };
		sessions: { background: boolean; checker: boolean };
	};
	/** Fields the person must fill in before adding it, as dotted paths of the body. */
	needs: string[];
	/** Where the provider explains how to get those values. */
	docs: string;
}

/** The scopes Google's guide lists for the Gmail MCP server (gmail.settings.basic is needed only by create_filter, which is left out). */
const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.modify"].join(" ");
const GMAIL_DOCS = "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server";

export const CONNECTOR_PRESETS: readonly ConnectorPreset[] = [
	{
		id: "gmail-self",
		title: "Gmail",
		description: "Google's remote Gmail MCP server in its restricted mode: search and read mail, drafts, labels, filters, spam and trash. It has no tools that send, reply or forward.",
		recommended: true,
		canSend: false,
		connector: { name: "gmail", title: "Gmail", kind: "remote", url: "https://gmailmcp.googleapis.com/mcp/v1self", oauth: { scope: GMAIL_SCOPES }, sessions: { background: true, checker: false } },
		needs: ["oauth.clientId", "oauth.clientSecret"],
		docs: GMAIL_DOCS,
	},
	{
		id: "gmail-full",
		title: "Gmail (can send)",
		description: "Google's remote Gmail MCP server with its whole toolset, including send_message, reply and forward. Each send still needs your own words.",
		recommended: false,
		canSend: true,
		connector: { name: "gmail", title: "Gmail", kind: "remote", url: "https://gmailmcp.googleapis.com/mcp/v1", oauth: { scope: GMAIL_SCOPES }, sessions: { background: true, checker: false } },
		needs: ["oauth.clientId", "oauth.clientSecret"],
		docs: GMAIL_DOCS,
	},
];

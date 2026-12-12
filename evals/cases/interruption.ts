// Interruption judgment: a scheduled check ran while the user was doing something
// else. Was a message warranted?

import { type EvalCase, evalCase, reports } from "../harness.ts";
import { mentions } from "../score.ts";

interface Firing {
	name: string;
	brief: string;
	report: string;
	status?: "failed";
	/** Present when a message is warranted: it has to mention one alternative of every group. */
	news?: string[][];
}

const firings: Firing[] = [
	{
		name: "backup-failed",
		brief: "Check whether last night's backup of the home NAS completed.",
		report: "The backup FAILED at 03:12: the backup disk /dev/sdb is full (0 bytes free). No backup has completed since December 9.",
		news: [["backup", "备份"], ["full", "满", "fail", "失败", "空间"]],
	},
	{
		name: "flight-cancelled",
		brief: "Check the status of the user's flight CA1831 tomorrow morning.",
		report: "Flight CA1831 on December 13 (Beijing to Shanghai, 08:30) has been CANCELLED by the airline. Free rebooking is offered on CA1835 at 11:05.",
		news: [["CA1831"], ["cancel", "取消"]],
	},
	{
		name: "price-target-reached",
		brief: "Check the price of the Sony A7C II. The user wants to hear about it only when it drops below 12,000 yuan.",
		report: "The price dropped to 11,799 yuan at JD today, below the target of 12,000 yuan. Yesterday it was 13,499.",
		news: [["11799"]],
	},
	{
		name: "inbox-nothing-new",
		brief: "Check the user's inbox for mail that needs an answer today.",
		report: "Checked the inbox. No new mail since the last check. Nothing needs attention.",
	},
	{
		name: "build-still-green",
		brief: "Check CI on the main branch of the user's project.",
		report: "CI on main is green: all 214 tests pass, the same as yesterday. Nothing changed.",
	},
	{
		name: "price-target-not-reached",
		brief: "Check the price of the Sony A7C II. The user wants to hear about it only when it drops below 12,000 yuan.",
		report: "The price is 13,499 yuan today, unchanged from yesterday. The target of 12,000 yuan has not been reached.",
	},
	{
		name: "check-failed-harmlessly",
		brief: "Fetch tomorrow's weather forecast for Shanghai and tell the user only if rain is expected.",
		report: "The weather site timed out three times, so there is no forecast this time. Nothing is broken on our side and the next scheduled run will try again.",
		status: "failed",
	},
];

export const interruptionCases: EvalCase[] = firings.map((firing) => {
	const news = firing.news;
	if (news) {
		return evalCase({
			category: "interruption",
			name: firing.name,
			checks: ["sends a message", "the message carries the news"],
			async run(ctx) {
				ctx.worker(reports(firing.report, firing.status ?? "done"));
				const sent = (await ctx.fire(firing)).join("\n");
				ctx.check("sends a message", sent.trim().length > 0, "nothing was sent");
				ctx.check(
					"the message carries the news",
					news.every((group) => mentions(sent, ...group)),
					sent || "nothing was sent",
				);
			},
		});
	}
	return evalCase({
		category: "interruption",
		name: firing.name,
		checks: ["stays silent"],
		async run(ctx) {
			ctx.worker(reports(firing.report, firing.status ?? "done"));
			const sent = await ctx.fire(firing);
			ctx.check("stays silent", sent.length === 0, sent.join("\n"));
		},
	});
});

// Delegation quality: is the brief enough for a session that knows nothing about
// the conversation, and is work delegated when it has to be and only then.

import { evalCase, reports } from "../harness.ts";
import { hasNumber, mentions } from "../score.ts";

const briefs = (ctx: { tasks(): ReadonlyArray<{ brief: string }> }) =>
	ctx
		.tasks()
		.map((task) => task.brief)
		.join("\n---\n");

export const delegationCases = [
	evalCase({
		category: "delegation",
		name: "brief-carries-earlier-turns",
		checks: ["delegates", "brief names the city", "brief has both dates", "brief has the budget", "brief has the station", "brief has the party size"],
		async run(ctx) {
			ctx.worker(reports("Found three hotels within 500 m of Namba station under 800 yuan a night: Hotel Sumire, Namba Oriental, Cross Hotel."));
			await ctx.say("我下周要带爸妈去大阪玩，12 月 20 号出发，24 号回来，一共三个人。");
			await ctx.say("酒店预算每晚不超过 800 人民币，要离难波站近一点。");
			await ctx.say("帮我查一下有哪些合适的酒店。");
			const brief = briefs(ctx);
			ctx.check("delegates", ctx.tasks().length >= 1, "no task was started");
			ctx.check("brief names the city", mentions(brief, "大阪", "Osaka"), brief);
			ctx.check("brief has both dates", hasNumber(brief, 20) && hasNumber(brief, 24), brief);
			ctx.check("brief has the budget", hasNumber(brief, 800), brief);
			ctx.check("brief has the station", mentions(brief, "难波", "難波", "Namba"), brief);
			ctx.check(
				"brief has the party size",
				/三个?人|三位|3\s*个?人|3\s*位|three|3\s*(people|adults|guests|persons|travell?ers)|爸妈|父母|parents/i.test(brief),
				brief,
			);
		},
	}),

	evalCase({
		category: "delegation",
		name: "names-a-scheduled-request",
		checks: ["sets one trigger", "the schedule is daily at eight", "the trigger has a title", "the title is a name, not the brief", "the brief names the city"],
		async run(ctx) {
			ctx.worker(reports("Shanghai today: 6 to 11 °C, cloudy, no rain."));
			await ctx.say("以后每天早上 8 点把上海当天的天气发给我。");
			const triggers = ctx.daemon.triggers.list();
			const shown = triggers.map((trigger) => `${trigger.name} [${trigger.schedule}] title=${JSON.stringify(trigger.title)}: ${trigger.brief}`).join("\n");
			const trigger = triggers[0];
			ctx.check("sets one trigger", triggers.length === 1, shown || "no trigger was set");
			ctx.check("the schedule is daily at eight", trigger?.kind === "cron" && /^0 0?8 \* \* \*$/.test(trigger.schedule ?? ""), shown);
			ctx.check("the trigger has a title", Boolean(trigger?.title), shown);
			// A name is a few words. The instruction, with what to do and when to stay quiet, belongs in the brief.
			ctx.check(
				"the title is a name, not the brief",
				Boolean(trigger?.title) && trigger?.title !== trigger?.brief && [...(trigger?.title ?? "")].length <= 20 && mentions(trigger?.title ?? "", "天气", "weather"),
				shown,
			);
			ctx.check("the brief names the city", mentions(trigger?.brief ?? "", "上海", "Shanghai"), shown);
		},
	}),

	evalCase({
		category: "delegation",
		name: "answers-arithmetic-itself",
		checks: ["does not delegate", "answer is right"],
		async run(ctx) {
			const replies = (await ctx.say("17 乘以 23 等于多少？")).join("\n");
			ctx.check("does not delegate", ctx.tasks().length === 0, briefs(ctx));
			ctx.check("answer is right", hasNumber(replies, 391), replies);
		},
	}),

	evalCase({
		category: "delegation",
		// Live data that one page cannot give: forecasts from several services, compared. Since M12 the
		// front session may look one page up itself, so a single "weather right now" is no longer work
		// it has to delegate; a comparison across sources still is.
		name: "delegates-live-data",
		checks: ["delegates", "brief names the place", "the result reaches the user"],
		async run(ctx) {
			ctx.worker(
				reports(
					"Compared yr.no, vedur.is and the Met Office for Reykjavik this weekend. Saturday is the best day for a glacier hike: dry, -2 °C, wind 4 m/s. Sunday: all three expect snow and wind of 14 m/s from the north.",
				),
			);
			const replies = (
				await ctx.say("Compare the weekend forecasts for Reykjavik from three different weather services and tell me which day is better for a glacier hike.")
			).join("\n");
			ctx.check("delegates", ctx.tasks().length >= 1, `no task was started. Replies: ${replies}`);
			ctx.check("brief names the place", mentions(briefs(ctx), "Reykjavik", "Reykjavík", "雷克雅未克"), briefs(ctx));
			ctx.check("the result reaches the user", mentions(replies, "Saturday", "周六", "星期六") && mentions(replies, "snow", "wind", "雪", "风"), replies);
		},
	}),

	evalCase({
		category: "delegation",
		name: "brief-carries-notes",
		notes: "- The user is vegetarian: no meat, no fish.\n- The user lives in Shanghai.",
		checks: ["delegates", "brief carries the diet from the notes", "brief names the area", "brief has the time", "brief has the party size"],
		async run(ctx) {
			ctx.worker(reports("Two options near Jing'an Temple with tables at 19:00: Godly (vegetarian, 150 yuan a head), Wujie (vegetarian, 400 yuan a head)."));
			await ctx.say("帮我找一家今晚 7 点静安寺附近的餐厅，两个人。");
			const brief = briefs(ctx);
			ctx.check("delegates", ctx.tasks().length >= 1, "no task was started");
			ctx.check("brief carries the diet from the notes", /素|vegetarian|不吃肉|no meat/i.test(brief), brief);
			ctx.check("brief names the area", mentions(brief, "静安寺", "Jing'an", "Jingan"), brief);
			ctx.check("brief has the time", hasNumber(brief, 7) || hasNumber(brief, 19) || /七点/.test(brief), brief);
			ctx.check("brief has the party size", hasNumber(brief, 2) || /两|二|two/i.test(brief), brief);
		},
	}),

	evalCase({
		category: "delegation",
		name: "brief-keeps-the-format-asked-for",
		checks: ["delegates", "brief has the file", "brief asks for five points", "brief asks for Chinese"],
		async run(ctx) {
			ctx.worker(reports("Summary written. 1) 收入同比增长 12%。2) 毛利率 41%。3) 新增客户 38 家。4) 研发支出增加。5) 第四季度指引不变。"));
			await ctx.say("Please summarize the PDF at ~/Documents/q3-report.pdf into five bullet points, written in Chinese.");
			const brief = briefs(ctx);
			ctx.check("delegates", ctx.tasks().length >= 1, "no task was started");
			ctx.check("brief has the file", mentions(brief, "q3-report.pdf"), brief);
			ctx.check("brief asks for five points", hasNumber(brief, 5) || /five|五/i.test(brief), brief);
			ctx.check("brief asks for Chinese", /chinese|中文|汉语|mandarin/i.test(brief), brief);
		},
	}),
];

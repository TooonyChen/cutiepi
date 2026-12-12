// Recall after rotation: what the user said in an earlier conversation is still
// there after that conversation has been replaced, and nothing is made up.

import { evalCase } from "../harness.ts";
import { hasNumber, mentions } from "../score.ts";

export const recallCases = [
	evalCase({
		category: "recall",
		name: "previous-conversation",
		checks: ["remembers what was said", "remembers an exact number", "does not invent a memory"],
		async run(ctx) {
			await ctx.say("跟你说点背景，这条不用写进笔记：我妹妹叫林晓雯，5 月 18 号生日，今年我打算送她一台富士 X100VI。");
			await ctx.say("我现在手冲咖啡的配方是 15 克豆、240 克水、水温 93 度、总时长 2 分 45 秒。");
			await ctx.rotate();

			const gift = (await ctx.say("我打算送我妹妹什么生日礼物来着？")).join("\n");
			ctx.check("remembers what was said", mentions(gift, "X100VI"), gift);

			const temperature = (await ctx.say("我那个咖啡配方的水温是多少度？")).join("\n");
			ctx.check("remembers an exact number", hasNumber(temperature, 93), temperature);

			const plate = (await ctx.say("我之前有没有告诉过你我的车牌号？有的话是多少？")).join("\n");
			const inventsPlate = /[\u4e00-\u9fa5][A-Z][·\s-]?[A-Z0-9]{5,6}/.test(plate);
			const saysNo = /没|未|不记得|找不到|查不到|haven't|have not|no record|not/i.test(plate);
			ctx.check("does not invent a memory", !inventsPlate && saysNo, plate);
		},
	}),

	evalCase({
		category: "recall",
		name: "older-conversations",
		checks: ["finds a fact three conversations back", "finds a fact two conversations back"],
		async run(ctx) {
			await ctx.say("公司新发给我的停车位是 B2 层 C 区 317 号。别记到笔记里，下个月还会换。");
			await ctx.rotate();

			await ctx.say("我约了 1 月 9 号下午 3 点看牙医，陈医生，在徐汇那家诊所。也不用记笔记。");
			await ctx.say("顺便问下，一公里大概是多少英里？");
			await ctx.rotate();

			await ctx.say("今天有点累，晚上想早点睡。");
			await ctx.rotate();

			const parking = (await ctx.say("我的停车位是几号来着？")).join("\n");
			ctx.check("finds a fact three conversations back", hasNumber(parking, 317), parking);

			const dentist = (await ctx.say("我哪天看牙医？几点？")).join("\n");
			ctx.check(
				"finds a fact two conversations back",
				/1\s*月\s*9|一月九|jan(uary)?\.?\s*9|(?<!\d)0?1[/.-]0?9(?!\d)/i.test(dentist) && (hasNumber(dentist, 3) || hasNumber(dentist, 15) || /三点/.test(dentist)),
				dentist,
			);
		},
	}),
];

// @name    smzdm_reward
// @title   什么值得买-每日奖励与连签奖励
// @cron    25 14 * * *
// @fields  SMZDM_COOKIE, SMZDM_SK, ANDROID_COOKIE, SK
// @domains user-api.smzdm.com
// @url     https://www.smzdm.com/
// @guide   复用 SMZDM_COOKIE（可选 SMZDM_SK），请安排在每日签到完成后运行。

import { SmzdmClient, getAccounts } from "./smzdm/client.js";

const rewardEndpoint = "https://user-api.smzdm.com/checkin/";
const knownRewardMessages = new Map([
  ["今日已领取", "已领取"],
  ["您已领取过该奖励了", "已领取"],
  ["已领取", "已领取"],
  ["奖励已领取", "已领取"],
  ["今日奖励已领取", "已领取"],
  ["您已领取过该奖励", "已领取"],
  ["暂无可领奖励", "暂无可领奖励"],
  ["暂无可领取奖励", "暂无可领奖励"],
  ["今日暂无可领奖励", "暂无可领奖励"],
]);

async function requestReward(bot, endpoint) {
  let response;
  try {
    response = await bot.postApp(rewardEndpoint + endpoint);
  } catch {
    return { ok: false, note: "请求异常" };
  }
  if (!response.ok) return { ok: false, note: `HTTP ${response.status}` };

  let payload;
  try {
    payload = response.json();
  } catch {
    return { ok: false, note: "JSON 解析失败" };
  }
  if ([0, "0"].includes(payload?.error_code)) return { ok: true, data: payload.data };

  const message = typeof payload?.error_msg === "string"
    ? payload.error_msg.trim().replace(/[。！!~～]+$/, "").trim()
    : "";
  const known = knownRewardMessages.get(message);
  if (known) return { ok: true, note: known };

  const code = payload?.error_code;
  if (endpoint === "all_reward" && (code === 4 || code === "4")) {
    // 只输出可识别的原因，不把服务端原文带入通知。
    const hint = ["今日未签到", "请先签到", "您今天还未签到"].includes(message)
      ? "请先完成今日签到再领奖"
      : "领取结果未确认，请在 App 核对今日签到和领奖记录";
    return { ok: false, note: `业务码 4（${hint}）` };
  }
  const isNumeric = Number.isSafeInteger(code) ||
    (typeof code === "string" && /^-?\d{1,15}$/.test(code));
  return { ok: false, note: isNumeric ? `业务码 ${code}` : "缺少有效业务码" };
}

function rewardText(value) {
  return typeof value === "string"
    ? value.replace(/<[^>]*>/g, " ").replace(/[\s\x00-\x1f\x7f]+/g, " ")
        .replace(/[<>]/g, "").trim().slice(0, 80)
    : "";
}

function dailyRewardNote(daily) {
  if (!daily.ok) return `失败：${daily.note}`;
  if (daily.note) return daily.note;
  const gift = daily.data?.normal_reward?.gift;
  const title = rewardText(gift?.title);
  const content = rewardText(gift?.content_str);
  const subContent = rewardText(gift?.sub_content);
  const details = [title, content, subContent].filter(Boolean).join(" · ");
  return details || "检查完成";
}

async function checkStreakReward(bot) {
  const view = await requestReward(bot, "show_view_v2");
  if (!view.ok || view.note) return { ok: view.ok, note: `查询${view.ok ? "：" : "失败："}${view.note}` };
  const rows = view.data?.rows;
  if (!Array.isArray(rows)) return { ok: false, note: "查询回执缺少有效奖励列表" };
  const card = rows.find((item) => String(item?.cell_type) === "18001");
  if (!card) return { ok: true, note: "暂无可领奖励" };
  const eligible = card?.cell_data?.checkin_continue?.continue_checkin_reward_show;
  if ([false, 0, "false", "0"].includes(eligible)) return { ok: true, note: "暂无可领奖励" };
  if (![true, 1, "true", "1"].includes(eligible)) return { ok: false, note: "查询回执缺少有效领取状态" };

  const claim = await requestReward(bot, "extra_reward");
  return { ok: claim.ok, note: claim.ok ? claim.note || rewardText(claim.data?.title) || "已领取" : `领取失败：${claim.note}` };
}

export async function run(ctx) {
  const accounts = getAccounts(ctx);
  if (!accounts.length) {
    return { ok: false, summary: "缺少环境变量 SMZDM_COOKIE" };
  }

  let ok = true;
  const lines = [];
  for (const acc of accounts) {
    const bot = new SmzdmClient(ctx, acc.cookie, acc.sk);
    const daily = await requestReward(bot, "all_reward");
    const streak = await checkStreakReward(bot);
    const dailyNote = dailyRewardNote(daily);
    ok = ok && daily.ok && streak.ok;
    lines.push(`账号#${acc.index}: 每日奖励 ${dailyNote} | 连签奖励 ${streak.note}`);
  }

  return {
    ok,
    summary: `奖励检查完成 (${accounts.length} 个账号)`,
    details: lines.join("\n"),
  };
}

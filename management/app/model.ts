export const resets = {
  NO_RESET: "Не сбрасывать",
  DAY: "Каждый день",
  WEEK: "Каждую неделю",
  MONTH: "Каждый месяц",
  MONTH_ROLLING: "Через месяц от даты старта",
};
export type Team = { uuid: string; name: string };
export type Teams = { internal: Team[]; external: Team[] };
export type Fields = {
  expireAt: string;
  activeInternalSquads: string[];
  externalSquadUuid: string | null;
  trafficLimitBytes: number;
  trafficLimitStrategy: keyof typeof resets;
  hwidDeviceLimit: number | null;
  telegramId: number | null;
  email: string | null;
  tag: string | null;
  description: string | null;
};
export type Person = {
  username: string;
  id: number;
  expireAt: string;
  status: string;
};
export type User = Person & Fields & { version: string };
export type ServerNode = {
  uuid: string;
  name: string;
  place: string;
  state: string;
  price: string;
  due: string | null;
  source: boolean;
  provider: string;
  url: string;
  custom: string;
  service: string;
};
export const DAY = 86400000;
export function term(due: string | null, now = Date.now()) {
  if (!due || !Number.isFinite(Date.parse(due))) return "Срок неизвестен";
  const days = Math.ceil((Date.parse(due) - now) / DAY);
  if (days <= 0) return "Срок истёк";
  const last = days % 10;
  const unit =
    days % 100 >= 11 && days % 100 <= 14
      ? "дней"
      : last === 1
        ? "день"
        : last >= 2 && last <= 4
          ? "дня"
          : "дней";
  return "Истекает через " + days + " " + unit;
}
export function delta<T extends object>(before: T, after: Partial<T>) {
  const result: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    const norm = (value: unknown) =>
      JSON.stringify(Array.isArray(value) ? [...value].sort() : value);
    if (norm(before[key]) !== norm(after[key])) result[key] = after[key];
  }
  return result;
}

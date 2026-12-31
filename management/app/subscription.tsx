"use client";
import { useEffect, useRef, useState } from "react";
import { api, dateText } from "./request";
import {
  DAY,
  delta,
  resets,
  type Teams,
  type Fields,
  type User,
} from "./model";
const names: Record<keyof Fields, string> = {
  expireAt: "Дата и время окончания",
  activeInternalSquads: "Внутренние сквады",
  trafficLimitBytes: "Лимит трафика",
  hwidDeviceLimit: "Устройства",
  externalSquadUuid: "Внешний сквад",
  trafficLimitStrategy: "Сброс трафика",
  telegramId: "Telegram ID",
  email: "Email",
  tag: "Тег",
  description: "Описание",
};
const unit = 2 ** 30;
function localTime(date: string) {
  const t = new Date(date);
  return new Date(+t - t.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
type Result = { id: number; username: string; url: string; demo: boolean };
export function Subscription({ id }: { id?: string }) {
  const [init, load] = useState<{ teams: Teams; user?: User }>(),
    [error, fail] = useState("");
  useEffect(() => {
    let stale = false;
    Promise.all([
      api<Teams>("teams"),
      id ? api<User>("user&id=" + id) : undefined,
    ])
      .then(([teams, user]) => {
        if (!stale) load({ teams, user });
      })
      .catch((e) => {
        if (!stale) fail(e.message);
      });
    return () => {
      stale = true;
    };
  }, [id]);
  if (error) return <p className="error">{error}</p>;
  if (!init) return <p className="hint">Загрузка…</p>;
  return <Editor {...init} />;
}
function Editor({ teams, user }: { teams: Teams; user?: User }) {
  const [current, update] = useState(user);
  const [username, setName] = useState("");
  const [fields, set] = useState<Fields>(() => {
    if (user)
      return Object.fromEntries(
        Object.keys(names).map((k) => [k, user[k as keyof Fields]]),
      ) as Fields;
    const d = new Date(Date.now() + 30 * DAY);
    d.setHours(18, 0, 0, 0);
    return {
      expireAt: d.toISOString(),
      activeInternalSquads: teams.internal.slice(0, 1).map((s) => s.uuid),
      trafficLimitBytes: 0,
      hwidDeviceLimit: 3,
      externalSquadUuid: null,
      trafficLimitStrategy: "NO_RESET",
      telegramId: null,
      email: null,
      tag: null,
      description: null,
    };
  });
  const [end, setEnd] = useState(localTime(fields.expireAt));
  const [traffic, setTraffic] = useState(
    fields.trafficLimitBytes ? String(fields.trafficLimitBytes / unit) : "",
  );
  const [message, report] = useState(""),
    [error, fail] = useState(""),
    [created, done] = useState<Result>(),
    [saving, wait] = useState(false);
  const lock = useRef(false),
    extra = useRef<HTMLDetailsElement>(null),
    external = useRef<HTMLDetailsElement>(null);
  function closeExternal(refocus = false) {
    const picker = external.current;
    if (!picker) return;
    picker.open = false;
    if (refocus) picker.querySelector("summary")?.focus();
  }
  function chooseExternal(value: string | null) {
    change("externalSquadUuid", value);
    closeExternal(true);
  }
  function change<K extends keyof Fields>(key: K, v: Fields[K]) {
    set((prev) => ({ ...prev, [key]: v }));
    report("");
    fail("");
  }
  const patch = current ? delta<Fields>(current, fields) : {};
  const changed = Object.keys(patch) as (keyof Fields)[];
  function display(k: keyof Fields, data: Fields) {
    const v = data[k];
    switch (k) {
      case "expireAt":
        return dateText(data.expireAt);
      case "activeInternalSquads":
        return (
          data.activeInternalSquads
            .map((id) => teams.internal.find((t) => t.uuid === id)?.name || id)
            .join(", ") || "Нет"
        );
      case "externalSquadUuid":
        return (
          teams.external.find((t) => t.uuid === v)?.name ||
          v?.toString() ||
          "Не выбран"
        );
      case "trafficLimitBytes":
        return v ? Number(v) / unit + " ГБ" : "Без лимита";
      case "hwidDeviceLimit":
        return v === null ? "По умолчанию" : v === 0 ? "Без лимита" : String(v);
      case "trafficLimitStrategy":
        return resets[data.trafficLimitStrategy];
      default:
        return v?.toString() || "—";
    }
  }
  async function save() {
    if (lock.current || created) return;
    if (
      (!current || patch.expireAt) &&
      !(Date.parse(fields.expireAt) > Date.now())
    ) {
      fail("Выберите дату в будущем.");
      return;
    }
    if (!Number.isSafeInteger(fields.trafficLimitBytes)) {
      fail("Проверьте лимит трафика.");
      return;
    }
    lock.current = true;
    wait(true);
    fail("");
    report("");
    try {
      if (current) {
        if (!changed.length) return;
        const saved = await api<User>("user", "PATCH", {
          id: current.id,
          version: current.version,
          fields: patch,
        });
        update(saved);
        report("Изменения сохранены");
      } else
        done(
          await api<Result>("create", "POST", {
            username: username.trim(),
            ...fields,
          }),
        );
    } catch (e) {
      const problem=e as Error & { code?: string; readback?: any };
      if(problem.code==='WRITE_UNKNOWN'&&problem.readback){
        if(current&&problem.readback.id===current.id)update(problem.readback);
        if(!current&&Array.isArray(problem.readback)){
          const found=problem.readback.find(x=>x.username===username.trim());
          if(found)problem.message+=' В текущем списке уже есть это имя · ID '+found.id+'. Откройте подписку из списка.';
        }
      }
      fail(problem.message);
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  if (created)
    return (
      <section className="card form-panel" aria-live="polite">
        <h2 className="name">Подписка создана</h2>
        <p>
          {created.username} · ID {created.id}
        </p>
        {created.demo && (
          <p className="place">Тестовая ссылка не подключает VPN.</p>
        )}
        {created.url ? (
          <>
            <input
              className="copy"
              aria-label="Ссылка на подписку"
              value={created.url}
              readOnly
              onFocus={(e) => e.target.select()}
            />
            <button
              className="action main"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(created.url);
                  report("Ссылка скопирована");
                } catch {
                  document.querySelector<HTMLInputElement>(".copy")?.select();
                  report("Скопируйте выделенную ссылку вручную.");
                }
              }}
            >
              Скопировать ссылку
            </button>
          </>
        ) : (
          <p className="error">Панель не вернула ссылку.</p>
        )}
        {message && <p className="result">{message}</p>}
        <a className="action" href="#home">
          На главную
        </a>
      </section>
    );
  const selected = fields.activeInternalSquads;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onInvalid={(e) => {
        if (extra.current?.contains(e.target as Node))
          extra.current.open = true;
      }}
    >
      <p className="hint">
        {current
          ? "Меняются только поля, которые ты исправил."
          : "Новая VPN-подписка"}
      </p>
      <fieldset disabled={saving}>
        <div className="card form-panel">
          {current ? (
            <>
              <p className="eyebrow">ПОЛЬЗОВАТЕЛЬ</p>
              <p className="person-name">{current.username}</p>
            </>
          ) : (
            <label className="field">
              Юзернейм
              <input
                name="username"
                required
                autoCapitalize="none"
                autoComplete="off"
                placeholder="demo_user"
                value={username}
                pattern="[a-zA-Z0-9_\-]{3,36}"
                maxLength={36}
                title="От 3 до 36 символов. Латинские буквы, цифры, дефис или подчёркивание"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <label className="field">
            Дата и время окончания
            <span className="calendar">
              <span aria-hidden="true">{dateText(fields.expireAt)}</span>
              <input
                type="datetime-local"
                name="expiry"
                required
                value={end}
                onChange={(e) => {
                  const v = e.target.value;
                  setEnd(v);
                  change(
                    "expireAt",
                    !v
                      ? ""
                      : current && v === localTime(current.expireAt)
                        ? current.expireAt
                        : new Date(v).toISOString(),
                  );
                }}
              />
            </span>
          </label>
          <div className="field">
            <span>Внутренний сквад</span>
            <details className="squads">
              <summary>
                {selected.length
                  ? display("activeInternalSquads", fields)
                  : "Не выбран"}
              </summary>
              {teams.internal.map((t) => (
                <label key={t.uuid}>
                  <input
                    type="checkbox"
                    checked={selected.includes(t.uuid)}
                    onChange={(e) =>
                      change(
                        "activeInternalSquads",
                        e.target.checked
                          ? [...selected, t.uuid]
                          : selected.filter((s) => s !== t.uuid),
                      )
                    }
                  />
                  {t.name}
                </label>
              ))}
              {!teams.internal.length && (
                <p className="place">Нет доступных сквадов</p>
              )}
            </details>
          </div>
          <div className="pair">
            <label className="field">
              Лимит трафика, ГБ
              <input
                name="traffic"
                placeholder="Без лимита"
                type="number"
                step="any"
                min="0"
                inputMode="decimal"
                value={traffic}
                onChange={(e) => {
                  setTraffic(e.target.value);
                  change(
                    "trafficLimitBytes",
                    Math.round(Number(e.target.value) * unit),
                  );
                }}
              />
            </label>
            <label className="field">
              Устройства
              <input
                type="number"
                name="devices"
                min="0"
                step="1"
                inputMode="numeric"
                placeholder="По умолчанию"
                value={fields.hwidDeviceLimit ?? ""}
                onChange={(e) =>
                  change(
                    "hwidDeviceLimit",
                    e.target.value === "" ? null : +e.target.value,
                  )
                }
              />
            </label>
          </div>
        </div>
        <details ref={extra} className="card extras">
          <summary>Дополнительные настройки</summary>
          <div className="pair">
            <div className="field">
              <span id="externalSquadLabel">Внешний сквад</span>
              {/* Team names can be sensitive. Keep this picker inside the WebView
                  rather than Android's separate native select popup. */}
              <details ref={external} className="squads"
                onKeyDown={(e) => {
                  if (e.key === "Escape" && external.current?.open) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeExternal(true);
                  }
                }}
                onBlur={(e) => {
                  if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node))
                    closeExternal();
                }}
              >
                <summary aria-label={"Внешний сквад: " + display("externalSquadUuid", fields)}>
                  {display("externalSquadUuid", fields)}
                </summary>
                <div role="radiogroup" aria-labelledby="externalSquadLabel">
                  <label>
                    <input type="radio" name="external" value=""
                      checked={!fields.externalSquadUuid}
                      onChange={() => chooseExternal(null)}
                      onClick={() => { if (!fields.externalSquadUuid) closeExternal(true); }}
                    />
                    Не выбран
                  </label>
                  {teams.external.map((t) => (
                    <label key={t.uuid}>
                      <input type="radio" name="external" value={t.uuid}
                        checked={fields.externalSquadUuid === t.uuid}
                        onChange={() => chooseExternal(t.uuid)}
                        onClick={() => { if (fields.externalSquadUuid === t.uuid) closeExternal(true); }}
                      />
                      {t.name}
                    </label>
                  ))}
                </div>
              </details>
            </div>
            <label className="field">
              Сброс трафика
              <select
                name="reset"
                value={fields.trafficLimitStrategy}
                onChange={(e) =>
                  change(
                    "trafficLimitStrategy",
                    e.target.value as Fields["trafficLimitStrategy"],
                  )
                }
              >
                {Object.entries(resets).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            Telegram ID
            <input
              name="telegram"
              inputMode="numeric"
              pattern="[1-9][0-9]{0,15}"
              value={fields.telegramId ?? ""}
              onChange={(e) => {
                if (/^\d*$/.test(e.target.value))
                  change("telegramId", e.target.value ? +e.target.value : null);
              }}
            />
          </label>
          <label className="field">
            Email
            <input
              name="email"
              type="email"
              value={fields.email || ""}
              onChange={(e) => change("email", e.target.value || null)}
            />
          </label>
          <label className="field">
            Тег
            <input
              name="tag"
              value={fields.tag || ""}
              maxLength={16}
              pattern="[A-Z0-9_]+"
              title="Латинские буквы, цифры или подчёркивание"
              onChange={(e) =>
                change("tag", e.target.value.toUpperCase() || null)
              }
            />
          </label>
          <label className="field">
            Описание
            <textarea
              name="note"
              rows={2}
              maxLength={4096}
              value={fields.description || ""}
              onChange={(e) => change("description", e.target.value || null)}
            />
          </label>
        </details>
      </fieldset>
      {current && (
        <section aria-live="polite">
          {(changed.length ? changed : ["expireAt" as const]).map((k) => (
            <div className="card comparison" key={k}>
              {changed.length > 0 && <p className="caption key">{names[k]}</p>}
              <div>
                <p className="caption">Было</p>
                <b>{display(k, current)}</b>
              </div>
              <div>
                <p className="caption">Станет</p>
                <b>{display(k, fields)}</b>
              </div>
            </div>
          ))}
        </section>
      )}
      <button
        type="submit"
        className="action main"
        disabled={saving || (!!current && !changed.length)}
      >
        {saving
          ? "Сохранение…"
          : current
            ? "Сохранить изменения"
            : "Создать подписку"}
      </button>
      <p className={error ? "error" : "result"} role="status">
        {error || message}
      </p>
    </form>
  );
}

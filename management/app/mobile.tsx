"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil } from "lucide-react";
import { badge, Hero, serverIcon } from "./graphics";
import { term, type Person, type ServerNode } from "./model";
import { Subscription } from "./subscription";
import { api, dateText } from "./request";

type Snapshot = { nodes: ServerNode[]; demo: boolean; reminders: boolean };
function Card({
  node: n,
  detail = false,
}: {
  node: ServerNode;
  detail?: boolean;
}) {
  const content = (
    <>
      <div className="nodehead">
        {serverIcon}
        <div>
          <h2 className="name">{n.name}</h2>
          <p className="place">{n.place}</p>
        </div>
        <span className={"state " + (n.state === "Онлайн" ? "" : "offline")}>
          <i />
          {n.state}
        </span>
      </div>
      <div className="figures">
        <div>
          <p className="caption">Стоимость</p>
          <p className={n.price ? "amount" : "missing"}>
            {n.price || "Неизвестна"}
          </p>
        </div>
        <div>
          <p className="caption">Срок действия</p>
          <p className={n.due ? "date" : "missing"}>{term(n.due)}</p>
          {n.source && <p className="place">Дата из названия в панели</p>}
        </div>
      </div>
    </>
  );
  return detail ? (
    <article className="card">{content}</article>
  ) : (
    <a className="card node" href={"#node/" + n.uuid}>
      {content}
    </a>
  );
}
function Search({ q, change }: { q: string; change: (v: string) => void }) {
  const [rows, set] = useState<Person[] | null>(null),
    [error, fail] = useState("");
  useEffect(() => {
    let stale = false;
    set(null);
    fail("");
    const timer = setTimeout(
      () =>
        api<Person[]>("search&q=" + encodeURIComponent(q))
          .then((r) => {
            if (!stale) set(r);
          })
          .catch((e) => {
            if (!stale) fail(e.message);
          }),
      q ? 200 : 0,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q]);
  return (
    <>
      <p className="hint">Выбери пользователя</p>
      <label className="card field">
        Поиск по юзернейму или ID
        <input
          autoComplete="off"
          type="search"
          placeholder="Например, demo_user"
          value={q}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <div className="records" aria-live="polite">
        {error ? (
          <p className="error">{error}</p>
        ) : !rows ? (
          <p className="hint">Поиск…</p>
        ) : !rows.length ? (
          <p className="hint">Пользователь не найден</p>
        ) : (
          rows.map((p) => (
            <a key={p.id} className="card person" href={"#edit/" + p.id}>
              <span className="avatar">
                {p.username
                  .split(/[_-]/)
                  .map((s) => s[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()}
              </span>
              <div>
                <h2 className="name">{p.username}</h2>
                <p className="place">
                  {p.status === "DISABLED"
                    ? "Отключена"
                    : Date.parse(p.expireAt) <= Date.now() ||
                        p.status === "EXPIRED"
                      ? "Срок истёк"
                      : (p.status === "LIMITED" ? "Ограничена" : "Активна") +
                        " · до " +
                        dateText(p.expireAt, false)}
                </p>
              </div>
              <ChevronRight />
            </a>
          ))
        )}
      </div>
    </>
  );
}
function Detail({
  n,
  snapshot,
  refresh,
}: {
  n: ServerNode;
  snapshot: Snapshot;
  refresh: () => Promise<Snapshot>;
}) {
  const [editing, edit] = useState(false),
    [value, set] = useState(n.custom),
    [msg, report] = useState(""),
    [busy, wait] = useState(false);
  async function perform(save: boolean) {
    if (busy) return;
    wait(true);
    report("");
    try {
      if (save)
        await api("hosting", "PUT", { uuid: n.uuid, url: value.trim() });
      const current = (await refresh()).nodes.find((x) => x.uuid === n.uuid);
      if (!current) return;
      if (save) {
        edit(false);
        report(value.trim() ? "Ссылка сохранена" : "Ручная ссылка удалена");
      } else
        report(
          (snapshot.demo ? "Тест · " : "") +
            (current.state === "Онлайн" ? "Нода доступна" : current.state) +
            " · Xray — " +
            current.service,
        );
    } catch (e) {
      report((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Card node={n} detail />
      <aside className="card info">
        <p className="eyebrow">НАПОМИНАНИЕ</p>
        <p>За 3 дня до окончания</p>
        <p className="place">
          {n.due ? "Срок до " + dateText(n.due) + ". " : "Срок неизвестен. "}
          {snapshot.demo
            ? "В тестовом режиме без отправки."
            : snapshot.reminders
              ? "При изменении срока дата пересчитается."
              : "Отправка не настроена."}
        </p>
      </aside>
      <div className="pair node-actions">
        <button
          className="action"
          disabled={busy}
          onClick={() => perform(false)}
        >
          {busy ? "Проверка…" : "Проверить"}
        </button>
        {n.url ? (
          <a
            className="action main"
            target="_blank"
            rel="noopener noreferrer"
            href={n.url}
          >
            Продлить
          </a>
        ) : (
          <button className="action main" onClick={() => edit(true)}>
            Продлить
          </button>
        )}
      </div>
      <button
        className="hosting"
        aria-expanded={editing}
        onClick={() => {
          set(n.custom);
          edit(!editing);
          report("");
        }}
      >
        {n.url
          ? n.custom
            ? new URL(n.url).hostname
            : n.provider || new URL(n.url).hostname
          : "Задать ссылку хостинга"}
        <Pencil size={14} />
      </button>
      {editing && (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            perform(true);
          }}
        >
          <label className="field">
            Сайт хостинга
            <input
              type="url"
              pattern="https://.*"
              value={value}
              onChange={(e) => set(e.target.value)}
              placeholder={n.url || "https://"}
              required={!n.custom}
            />
          </label>
          <p className="place">
            Ручная ссылка действует только для этой ноды. Очистите поле, чтобы
            использовать ссылку из панели.
          </p>
          <button className="action main" disabled={busy}>
            Сохранить ссылку
          </button>
        </form>
      )}
      <p className="result" aria-live="polite">
        {msg}
      </p>
    </>
  );
}
export default function Mobile() {
  const [route, go] = useState("home"),
    [data, load] = useState<Snapshot | null>(null),
    [error, fail] = useState(""),
    [q, change] = useState("");
  const request = useRef(0);
  const [screen, key] = route.split("/");
  async function refresh() {
    const num = ++request.current;
    try {
      const next = await api<Snapshot>("nodes");
      if (num === request.current) {
        load(next);
        fail("");
      }
      return next;
    } catch (e) {
      if (num === request.current) fail((e as Error).message);
      throw e;
    }
  }
  useEffect(() => {
    const nav = () => {
      const hash = location.hash.slice(1);
      go(
        /^(create|search|edit\/\d+|node\/[\da-f-]+)$/.test(hash)
          ? hash
          : "home",
      );
      if (!hash || hash === "home") change("");
      window.scrollTo(0, 0);
    };
    nav();
    window.addEventListener("hashchange", nav);
    return () => window.removeEventListener("hashchange", nav);
  }, []);
  useEffect(() => {
    if (!["node", "home"].includes(screen)) return;
    const tick = () => {
      if (!document.hidden) refresh().catch(() => {});
    };
    tick();
    const id = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [screen]);
  const node = data?.nodes.find((n) => n.uuid === key);
  if (screen === "home")
    return (
      <main className="screen">
        <Hero demo={data?.demo ?? null} />
        <section className="records" aria-label="Ноды">
          <h2 className="section-title">Ноды</h2>
          {error && (
            <p role="alert" className="error">
              {error}
              {data ? " Показаны последние данные." : ""}
            </p>
          )}
          {data?.nodes.map((n) => (
            <Card key={n.uuid} node={n} />
          ))}
          {data && !data.nodes.length && (
            <p className="hint">В панели пока нет нод</p>
          )}
        </section>
      </main>
    );
  return (
    <main className="screen">
      <div className="topbar">
        <a
          href={screen === "edit" ? "#search" : "#home"}
          className="back"
          aria-label="Назад"
        >
          <ChevronLeft />
        </a>
        {badge}УПРАВЛЕНИЕ
      </div>
      <h1 className="page-title">
        {screen === "node"
          ? node?.name || "Нода"
          : screen === "create"
            ? "Создать подписку"
            : "Изменить или продлить"}
      </h1>
      {screen === "search" ? (
        <Search q={q} change={change} />
      ) : screen === "node" ? (
        <>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {node && data ? (
            <Detail key={key} n={node} snapshot={data} refresh={refresh} />
          ) : (
            <p className="hint">
              {data ? "Нода больше не числится в панели." : "Загрузка…"}
            </p>
          )}
        </>
      ) : (
        <Subscription key={route} id={key} />
      )}
    </main>
  );
}

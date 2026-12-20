export function dateText(s: string, time = true) {
  const d = new Date(s);
  if (!Number.isFinite(+d)) return "—";
  return (
    d.toLocaleDateString("ru-RU") +
    (time
      ? ", " +
        d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      : "")
  );
}

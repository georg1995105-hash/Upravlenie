package pro.veor.upravlenie;

import java.time.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class RentalDates {
    static final ZoneId MOSCOW = ZoneId.of("Europe/Moscow");
    private static final Pattern SUFFIX = Pattern.compile("(?:^|\\s)([0-9]{2})\\.([0-9]{2})\\.([0-9]{4}|[0-9]{2})\\s*$");
    private static final Pattern ISO_DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern ISO_STAMP = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T.*");
    private RentalDates() {}

    static LocalDate today(Instant now) {
        return now.atZone(MOSCOW).toLocalDate();
    }

    private static LocalDate suffix(Matcher m) {
        try {
            int year = Integer.parseInt(m.group(3));
            if (m.group(3).length() == 2) year += 2000;
            if (year < 1) return null;
            return LocalDate.of(year, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(1)));
        } catch (DateTimeException e) {
            return null;
        }
    }

    private static LocalDate namedDue(String title) {
        Matcher m = SUFFIX.matcher(title == null ? "" : title);
        return m.find() ? suffix(m) : null;
    }

    static LocalDate due(String title, String raw) {
        LocalDate explicit = namedDue(title);
        return explicit != null ? explicit : structuredDue(raw);
    }

    static LocalDate nodeDue(String alias, String panelTitle, String structured) {
        LocalDate manual = namedDue(alias);
        if (manual != null) return manual;
        LocalDate official = structuredDue(structured);
        return official != null ? official : namedDue(panelTitle);
    }

    private static LocalDate structuredDue(String raw) {
        if (raw == null) return null;
        try {
            if (ISO_DATE.matcher(raw).matches()) return LocalDate.parse(raw);
            if (!ISO_STAMP.matcher(raw).matches()) return null;
            try {
                return OffsetDateTime.parse(raw).atZoneSameInstant(MOSCOW).toLocalDate();
            } catch (DateTimeException e) {
                return LocalDateTime.parse(raw).toLocalDate();
            }
        } catch (DateTimeException e) {
            return null;
        }
    }

    static String title(String shown) {
        Matcher m = SUFFIX.matcher(shown);
        if (m.find() && suffix(m) != null) {
            String prefix = shown.substring(0, m.start()).trim();
            if (!prefix.isEmpty()) return prefix;
        }
        return shown.trim();
    }

    static LocalDate canonicalDue(String raw) {
        return raw != null && ISO_DATE.matcher(raw).matches() ? structuredDue(raw) : null;
    }

    static Instant reminderAt(LocalDate due) {
        return due.minusDays(3).atTime(9,0).atZone(MOSCOW).toInstant();
    }

    static boolean shouldAlert(LocalDate due, Instant now) {
        return due != null && !today(now).isAfter(due) && !now.isBefore(reminderAt(due));
    }
}

package pro.veor.upravlenie;

import java.time.*;

public final class RentalDatesTest {
    private static void is(Object expected, Object actual) {
        if (!java.util.Objects.equals(expected,actual)) throw new AssertionError(expected+" != "+actual);
    }
    public static void main(String[] args) {
        LocalDate expiration=LocalDate.of(2026,12,26);
        is(expiration,RentalDates.due("Example CDN 26.12.26","2027-01-08"));
        is(expiration,RentalDates.due("Резервная VPS 26.12.2026","2027-01-08"));
        is(expiration,RentalDates.nodeDue("CDN 26.12.26","Panel 21.12.26","2027-01-08"));
        is(LocalDate.of(2027,1,8),RentalDates.nodeDue("","Panel 26.12.26","2027-01-08"));
        is(LocalDate.of(2027,1,8),RentalDates.nodeDue("CDN 31.02.26","Panel 26.12.26","2027-01-08"));
        is(expiration,RentalDates.nodeDue("CDN","Panel 26.12.26",null));
        is("Example CDN",RentalDates.title("Example CDN 26.12.26"));
        is(LocalDate.of(2000,2,29),RentalDates.due("Coin 29.02.00",null));
        is(null,RentalDates.due("Coin 29.02.26",null));
        is(null,RentalDates.due("Coin 31.04.2026",null));
        is(null,RentalDates.due("Coin 26.12.2026 extra",null));
        is(null,RentalDates.due("Coin-26.12.26",null));
        is(null,RentalDates.due("Coin 26.12.202",null));
        is(null,RentalDates.due("Coin 6.12.2026",null));
        is(LocalDate.of(2027,1,8),RentalDates.due("Coin 31.02.26","2027-01-08"));
        is(expiration,RentalDates.due("Reserve","2026-12-25T21:00:00Z"));
        is(LocalDate.of(2099,12,26),RentalDates.due("Reserve 26.12.99",null));
        is(LocalDate.of(2024,12,26),RentalDates.due("Expired 26.12.24","2026-12-26"));
        is(false,RentalDates.shouldAlert(expiration,RentalDates.today(Instant.parse("2026-12-22T20:59:59Z"))));
        is(true,RentalDates.shouldAlert(expiration,RentalDates.today(Instant.parse("2026-12-22T21:00:00Z"))));
        is(false,RentalDates.shouldAlert(expiration,LocalDate.of(2026,12,24)));
        is(false,RentalDates.shouldAlert(null,LocalDate.of(2026,12,23)));
        System.out.println("PASS: title priority, strict short/long suffix, valid calendar, fallback and Moscow D-3");
    }
}

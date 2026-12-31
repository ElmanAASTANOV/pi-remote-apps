# Database Viewer

Shows what is in an SQLite file on the Pi: its tables, their rows, and each value in full. Many small apps keep their data in such a file.

- **The file stays on the Pi.** A small program reads it there and sends only the rows you see: 20 at a time, or up to 1,000 if you choose so.
- **Nothing runs in between.** The program starts for each question and ends with its answer.
- **Your own SQL.** Everything that reads works, such as `JOIN`, `GROUP BY` and `WITH`. Everything that would change something is refused.
- **CSV.** All rows of a table, of a filter or of a query go straight into a file on your computer.
- **It never holds up the app that writes.** It takes no lock, also sees new rows that are still in the `-wal` file, and leaves nothing behind.

| | |
|---|---|
| Size on the card | 1.8 MB |
| Memory for a page of rows | 2 MB |
| Memory for a sort, a CSV file or a large query | up to 5 MB |

These were measured on 64-bit Linux with a table of 400,000 rows, not yet on a Pi Zero.

## What it can't do

- It changes nothing.
- A question may take 10 seconds, and a CSV file 20 minutes. A sort in a very large table may be stopped before its end.
- In a sorted table you can go through the first 20,000 rows. Search for what lies behind them.
- It opens no encrypted databases, and none of PostgreSQL or MySQL.

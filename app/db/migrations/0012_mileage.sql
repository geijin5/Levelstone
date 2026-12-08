-- Mileage log: a trip entered by hand has a date and miles, not clock times.
-- started_at holds the trip's date (noon UTC); ended_at is optional.
alter table trips alter column ended_at drop not null;
alter table trips drop constraint if exists trips_check;
alter table trips add constraint trips_times check (ended_at is null or ended_at > started_at);

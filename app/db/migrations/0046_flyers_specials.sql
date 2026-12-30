-- A shareable flyer for each fundraiser, and a special (a line and a photo) on each TV menu board.

alter table fundraisers add column share_token text unique check (share_token is null or share_token ~ '^[A-Za-z0-9_-]{20,64}$');
alter table fundraisers add column flyer_note text check (flyer_note is null or length(flyer_note) <= 300);

alter table menu_boards add column special text check (special is null or length(special) <= 120);
alter table menu_boards add column special_until date;
alter table menu_boards add column photo_path text;

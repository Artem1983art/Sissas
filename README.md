# 🗳️ Голосуй! — сайт опросов

Создаёшь опрос → получаешь ссылку + QR-код → отправляешь друзьям → смотришь результаты в реальном времени.
Без регистрации, сайт состоит из обычных статичных файлов.

## Что умеет
- Конструктор опросов: один вариант, несколько вариантов, свободный текст, оценка ★
- Обязательные вопросы, перемещение вопросов вверх/вниз
- Готовые шаблоны (куда идём, выбор даты, отзыв, да/нет, во что играем…)
- Ссылка на опрос создаётся автоматически (весь опрос зашит в ссылку), QR-код, кнопка «Поделиться»
- Результаты в реальном времени с анимированными графиками
- Автоудаление: при создании выбираешь срок хранения (от 1 дня до 2 месяцев, по умолчанию 2 месяца). После него ссылка показывает «Опрос удалён»
- Один голос с устройства, автозакрытие по дате, тёмная тема, конфетти 🎉
- Экспорт результатов в CSV (открывается в Excel / Google Таблицах)

## 1. Выложить на GitHub
Загрузи файлы `index.html`, `style.css`, `app.js`, `config.js`, `README.md` в корень репозитория (Add file → Upload files).

## 2. Подключить базу Supabase (бесплатно)
Сами по себе файлы голоса хранить не могут. Без базы сайт в **демо-режиме** (голоса видны только на твоём устройстве).

1. Зайди на https://supabase.com → Start your project → войди (можно через GitHub) → **New project**. Придумай название и пароль базы (сохрани), регион любой.
2. Когда проект создастся, слева открой **SQL Editor** → New query, вставь код ниже и нажми **Run**:

```sql
create table responses (
  id bigint generated always as identity primary key,
  poll_id text not null,
  ts bigint not null,
  a jsonb not null,
  x bigint not null
);
create index responses_poll on responses (poll_id);

alter table responses enable row level security;
revoke all on responses from anon, authenticated;
grant insert on responses to anon;

-- добавлять голоса можно, срок хранения не больше 2 месяцев
create policy add_vote on responses for insert to anon
  with check (
    jsonb_typeof(a) = 'object'
    and x <= (extract(epoch from now()) * 1000)::bigint + 5270400000
  );

-- читать результаты можно только по id опроса
create function get_responses(p_id text)
returns table (ts bigint, a jsonb)
language sql security definer set search_path = public as $$
  select r.ts, r.a from responses r
  where r.poll_id = p_id
    and r.x > (extract(epoch from now()) * 1000)::bigint
  order by r.ts desc limit 5000;
$$;

-- удалять можно только просроченные голоса
create function purge_poll(p_id text)
returns void
language sql security definer set search_path = public as $$
  delete from responses
  where poll_id = p_id
    and x < (extract(epoch from now()) * 1000)::bigint;
$$;

grant execute on function get_responses(text), purge_poll(text) to anon;
```

3. Слева **Project Settings → API** (или Data API). Скопируй **Project URL** и ключ **anon public** (в новых проектах он называется **publishable key**). Этот ключ публичный, его нормально хранить в сайте.
4. Открой `config.js`, вставь их в `SUPABASE_URL` и `SUPABASE_KEY`, сохрани (commit) на GitHub.

### Автоудаление по расписанию (по желанию)
Чтобы просроченные голоса стирались сами каждую ночь, без захода на сайт: **Database → Extensions** → включи `pg_cron`, затем в SQL Editor выполни:

```sql
select cron.schedule(
  'purge-expired-votes',
  '0 3 * * *',
  $$ delete from responses where x < (extract(epoch from now()) * 1000)::bigint $$
);
```

## Важно знать
- Ссылка на результаты (`#/r/...`) не секретная: кто её получил, тот видит ответы. Отправляй людям только ссылку для голосования.
- Защита «один голос с устройства» хранится в браузере — её можно обойти (режим инкогнито). Для дружеских опросов этого достаточно.

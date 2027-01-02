/* Чистая логика афиши: диапазоны дат, фильтры, группировка. Без DOM — проверяется тестами на Node.
 * В браузере доступна как глобальный объект TA, в Node — через require. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TA = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var DAY = 86400000;
  var RANGES = ['today', 'tomorrow', 'weekend', 'week', 'all', 'day'];
  var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var WEEKDAYS = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  var WEEKDAYS_FULL = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];

  function parseISO(s) { var p = s.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); }
  function toISO(d) { return d.toISOString().slice(0, 10); }
  function addDays(iso, n) { return toISO(new Date(parseISO(iso).getTime() + n * DAY)); }
  function weekday(iso) { return parseISO(iso).getUTCDay(); } // 0 — воскресенье

  /** Сегодняшняя дата по Москве (YYYY-MM-DD), независимо от пояса устройства. */
  function moscowToday(now) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(now || new Date());
  }

  function rangeFor(name, today, day) {
    if (name === 'day') {
      var d = /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? day : today;
      return [d, d];
    }
    if (name === 'today') return [today, today];
    if (name === 'tomorrow') { var t = addDays(today, 1); return [t, t]; }
    if (name === 'week') return [today, addDays(today, 6)];
    if (name === 'weekend') {
      var wd = weekday(today);
      if (wd === 6) return [today, addDays(today, 1)];
      if (wd === 0) return [today, today];
      return [addDays(today, 6 - wd), addDays(today, 7 - wd)];
    }
    return [today, addDays(today, 13)];
  }

  function inRange(ev, from, to) { var last = ev.end || ev.date; return ev.date <= to && last >= from; }
  function isRunning(ev, from) { return !!ev.end && ev.date < from; }

  /** Событие бесплатное: «бесплатно», «вход свободный», «0 ₽». Без цены — не считаем бесплатным. */
  function isFree(ev) {
    var p = (ev.price || '').toLowerCase();
    return /бесплат|вход\s+свобод|(^|\s)0\s*(?:₽|руб|р\.)/.test(p);
  }

  /** Поиск по названию, площадке и адресу (без учёта регистра); пустой запрос пропускает всё. */
  function matchQuery(ev, q) {
    q = (q || '').trim().toLowerCase();
    if (!q) return true;
    return (ev.title + ' ' + (ev.place || '') + ' ' + (ev.address || '')).toLowerCase().indexOf(q) >= 0;
  }

  /** Подпись цены для карточки: бесплатные подсвечиваем словом. */
  function priceLabel(ev) { return isFree(ev) ? 'бесплатно' : (ev.price || ''); }

  /** Краткая выжимка для карточки: первое предложение (или обрыв по слову) до max символов.
   *  Из названия не всегда понятно, что за мероприятие — в описании нужна суть. */
  function excerpt(text, max) {
    if (!text) return '';
    max = max || 140;
    var t = String(text).replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    var head = t.slice(0, max + 1);
    var m = head.match(/^(.*[.!?…])\s/);          // предложения, целиком уместившиеся в зону
    if (m && m[1].length >= 40) return m[1];
    var sp = head.lastIndexOf(' ');
    return head.slice(0, sp > 40 ? sp : max).replace(/[,.:;–-]+$/, '') + '…';
  }

  /** Добавить/убрать событие в избранном (id события, хранится в localStorage). */
  function toggleFav(list, id) {
    return list.indexOf(id) >= 0 ? list.filter(function (x) { return x !== id; }) : list.concat([id]);
  }
  /** Длящееся событие (3+ календарных дня): выставка, курс, серия — «можно зайти в любой день»,
   * в списке идёт ниже однодневных и двухдневных. */
  function isSeries(ev) { return !!ev.end && parseISO(ev.end).getTime() - parseISO(ev.date).getTime() >= 2 * DAY; }
  function byStart(a, b) {
    return a.date.localeCompare(b.date) || (a.time || '99:99').localeCompare(b.time || '99:99') || a.title.localeCompare(b.title, 'ru');
  }
  function byEnd(a, b) { return a.end.localeCompare(b.end) || a.title.localeCompare(b.title, 'ru'); }

  /** События диапазона с фильтром по направлениям и опциями
   *  { free, q, fav, favs, place, region }.
   *  place — площадка («Где»), region=true показывает и события области (по умолчанию только Тверь).
   *  Счётчики направлений считаются БЕЗ фильтра по направлениям, счётчики площадок — БЕЗ фильтра
   *  по месту (но с учётом направлений), чтобы на чипах было видно, сколько событий в каждом. */
  function select(events, range, categories, opts) {
    opts = opts || {};
    var from = range[0], to = range[1];
    var chosen = new Set(categories || []);
    var inR = events.filter(function (e) { return inRange(e, from, to); })
      .filter(function (e) { return opts.region || !e.city; })          // не-Тверь прячем по умолчанию
      .filter(function (e) { return !opts.free || isFree(e); })
      .filter(function (e) { return !opts.fav || (opts.favs || []).indexOf(e.id) >= 0; })
      .filter(function (e) { return matchQuery(e, opts.q); });
    var counts = {};
    inR.forEach(function (e) { counts[e.category] = (counts[e.category] || 0) + 1; });
    var inCats = chosen.size ? inR.filter(function (e) { return chosen.has(e.category); }) : inR;
    var venueCounts = {};
    inCats.forEach(function (e) { if (e.venue) venueCounts[e.venue] = (venueCounts[e.venue] || 0) + 1; });
    var filtered = opts.place ? inCats.filter(function (e) { return e.venue === opts.place; }) : inCats;
    // События других городов области не смешиваем с тверскими: в интерфейсе они идут
    // отдельным блоком ниже (с ярким тегом города на карточке).
    var local = filtered.filter(function (e) { return !e.city; });
    var other = filtered.filter(function (e) { return !!e.city; });
    return {
      regular: local.filter(function (e) { return !isRunning(e, from) && !isSeries(e); }).sort(byStart),
      series: local.filter(function (e) { return !isRunning(e, from) && isSeries(e); }).sort(byStart),
      running: local.filter(function (e) { return isRunning(e, from); }).sort(byEnd),
      other: other.filter(function (e) { return !isRunning(e, from) && !isSeries(e); }).sort(byStart),
      otherSeries: other.filter(function (e) { return !isRunning(e, from) && isSeries(e); }).sort(byStart),
      otherRunning: other.filter(function (e) { return isRunning(e, from); }).sort(byEnd),
      counts: counts,
      venueCounts: venueCounts,
      total: filtered.length
    };
  }

  function groupByDate(events) {
    var groups = [];
    events.forEach(function (e) {
      var last = groups[groups.length - 1];
      if (last && last.date === e.date) last.events.push(e);
      else groups.push({ date: e.date, events: [e] });
    });
    return groups;
  }

  function dayLabel(iso, today) {
    if (iso === today) return 'Сегодня';
    if (iso === addDays(today, 1)) return 'Завтра';
    var d = parseISO(iso);
    return WEEKDAYS[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
  }

  /** Понятный заголовок дня: «Сегодня, 2 января», «Завтра, 3 января», «Суббота, 9 января». */
  function fullDay(iso, today) {
    var d = parseISO(iso);
    var base = d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
    if (iso === today) return 'Сегодня, ' + base;
    if (iso === addDays(today, 1)) return 'Завтра, ' + base;
    return WEEKDAYS_FULL[d.getUTCDay()] + ', ' + base;
  }

  /** Заголовок выбранного периода: один день — fullDay, диапазон — «2–8 января». */
  function rangeTitle(range, today) {
    if (range[0] === range[1]) return fullDay(range[0], today);
    var a = parseISO(range[0]), b = parseISO(range[1]);
    if (a.getUTCMonth() === b.getUTCMonth()) {
      return a.getUTCDate() + '–' + b.getUTCDate() + ' ' + MONTHS[a.getUTCMonth()];
    }
    return a.getUTCDate() + ' ' + MONTHS[a.getUTCMonth()] + ' – ' + b.getUTCDate() + ' ' + MONTHS[b.getUTCMonth()];
  }

  function parseParams(search) {
    var m = /[?&]d=([^&#]*)/.exec(search || '');
    var name = m ? decodeURIComponent(m[1]) : '';
    return RANGES.indexOf(name) >= 0 ? name : 'week';
  }

  /** Час по Москве (0–23) независимо от пояса устройства. */
  function moscowHour(now) {
    var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', hour: '2-digit', hour12: false }).formatToParts(now || new Date());
    for (var i = 0; i < parts.length; i++) if (parts[i].type === 'hour') return Number(parts[i].value) % 24;
    return 0;
  }

  /** Главный день афиши: до 15:00 МСК — сегодня, с 15:00 — завтра. */
  function mainDay(now) { return moscowHour(now) < 15 ? 'today' : 'tomorrow'; }

  /** Какой период открыть по умолчанию: ?d=…, ?day=…, иначе главный день (до/после 15:00). */
  function initialRange(search, now) {
    var m = /[?&]d=([^&#]*)/.exec(search || '');
    var name = m ? decodeURIComponent(m[1]) : '';
    if (RANGES.indexOf(name) >= 0) return name;
    if (parseDay(search, moscowToday(now))) return 'day';
    return mainDay(now);
  }

  /** ?day=YYYY-MM-DD: своя дата, если входит в окно афиши (14 дней от сегодня), иначе null. */
  function parseDay(search, today) {
    var m = /[?&]day=([^&#]*)/.exec(search || '');
    var d = m ? decodeURIComponent(m[1]) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    return d >= today && d <= addDays(today, 13) ? d : null;
  }

  /** Какой таб выделить, когда выбран конкретный день (режим ?d=day). */
  function tabForDay(day, today) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return 'today';
    if (day === today) return 'today';
    if (day === addDays(today, 1)) return 'tomorrow';
    var wk = rangeFor('weekend', today);
    if (day >= wk[0] && day <= wk[1]) return 'weekend';
    var w = rangeFor('week', today);
    if (day >= w[0] && day <= w[1]) return 'week';
    return 'all';
  }

  /** Дни окна афиши для полосы выбора дня. */
  function dayList(today, n) {
    var out = [];
    for (var i = 0; i < (n || 14); i++) out.push(addDays(today, i));
    return out;
  }

  /** Короткая подпись для кнопки дня: { wd: 'Пн', num: 15 }. */
  function shortDay(iso) {
    var d = parseISO(iso);
    return { wd: WEEKDAYS[d.getUTCDay()], num: d.getUTCDate() };
  }

  /** Нажатие на чип: null — «Все» (сброс), иначе добавить/убрать направление. */
  function toggleCategory(current, category) {
    if (category === null) return [];
    return current.indexOf(category) >= 0 ? current.filter(function (c) { return c !== category; }) : current.concat([category]);
  }

  function timeLabel(ev) { return ev.time || 'в течение дня'; }

  return { RANGES: RANGES, moscowToday: moscowToday, moscowHour: moscowHour, mainDay: mainDay,
           initialRange: initialRange, addDays: addDays, rangeFor: rangeFor, select: select,
           groupByDate: groupByDate, dayLabel: dayLabel, fullDay: fullDay, rangeTitle: rangeTitle,
           parseParams: parseParams, toggleCategory: toggleCategory,
           timeLabel: timeLabel, parseDay: parseDay, dayList: dayList, shortDay: shortDay, tabForDay: tabForDay,
           isFree: isFree, matchQuery: matchQuery, priceLabel: priceLabel, toggleFav: toggleFav,
           excerpt: excerpt };
});

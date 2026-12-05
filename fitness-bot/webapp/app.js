/* Fitness Coach — мини-приложение v3 */
(function () {
  "use strict";

  var tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg) { tg.expand(); tg.setBackgroundColor && tg.setBackgroundColor("#0e1013"); }

  var initData = tg ? tg.initData : "";
  var $ = function (id) { return document.getElementById(id); };
  var state = null;
  var plan = null;
  var pendingState = null;
  var chatHistory = [];

  var VIEW_TITLES = {
    home: "Главная",
    workout: "Тренировки",
    food: "Питание",
    coach: "ИИ-тренер",
    progress: "Прогресс",
    paywall: "PRO"
  };

  function haptic(ok) {
    if (tg && tg.HapticFeedback) {
      try { tg.HapticFeedback.impactOccurred(ok ? "light" : "error"); } catch (e) {}
    }
  }

  function toast(text, ms) {
    var t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.hidden = true; }, ms || 2200);
  }

  function onErr(e) {
    if (e && e.code === "premium_required") { showView("paywall"); return; }
    toast(e && e.message ? e.message : "Ошибка");
  }

  function api(path, body, isForm) {
    var opts = {
      method: "POST",
      headers: { "X-Init-Data": initData },
    };
    if (isForm) {
      opts.body = body;
    } else {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body || {});
    }
    return fetch("/api" + path, opts).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) {
          var err = new Error(j.error || "Ошибка сервера");
          err.code = j.code;
          throw err;
        }
        return j;
      });
    });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- Данные тренировок ---------- */

  var WORKOUTS = [
    { id: "w_full_a", name: "Всё тело A", level: "Новичок", time: "20 мин", equip: "Без снаряжения",
      exercises: [
        { n: "Приседания", d: "3×15", t: 60 },
        { n: "Отжимания (с колен — можно)", d: "3×10", t: 60 },
        { n: "Выпады на месте", d: "3×10 на ногу", t: 60 },
        { n: "Планка", d: "3×30 сек", t: 45 },
        { n: "Ягодичный мостик", d: "3×15", t: 60 }
      ] },
    { id: "w_push", name: "Верх тела: жим", level: "Средний", time: "25 мин", equip: "Гантели",
      exercises: [
        { n: "Жим гантелей стоя", d: "4×10", t: 75 },
        { n: "Отжимания широкие", d: "4×12", t: 60 },
        { n: "Разводка гантелей", d: "3×12", t: 60 },
        { n: "Отжимания узкие", d: "3×8", t: 60 },
        { n: "Обратные отжимания от стула", d: "3×10", t: 60 }
      ] },
    { id: "w_legs", name: "Ноги и ягодицы", level: "Средний", time: "25 мин", equip: "Без снаряжения",
      exercises: [
        { n: "Приседания плие", d: "4×15", t: 60 },
        { n: "Болгарские выпады", d: "3×10 на ногу", t: 75 },
        { n: "Зашагивания на стул", d: "3×12", t: 60 },
        { n: "Ягодичный мостик на одной ноге", d: "3×10", t: 60 },
        { n: "Подъёмы на носки", d: "3×20", t: 45 }
      ] },
    { id: "w_core", name: "Пресс и кор", level: "Новичок", time: "15 мин", equip: "Без снаряжения",
      exercises: [
        { n: "Скручивания", d: "3×15", t: 45 },
        { n: "Велосипед", d: "3×20", t: 45 },
        { n: "Планка", d: "3×40 сек", t: 45 },
        { n: "Боковая планка", d: "3×20 сек на сторону", t: 45 },
        { n: "Подъёмы ног лёжа", d: "3×12", t: 45 }
      ] },
    { id: "w_hiit", name: "Жиросжигание HIIT", level: "Средний", time: "18 мин", equip: "Без снаряжения",
      exercises: [
        { n: "Джампинг джек", d: "4×30 сек", t: 30 },
        { n: "Бёрпи", d: "4×8", t: 45 },
        { n: "Бег на месте с высоким коленом", d: "4×30 сек", t: 30 },
        { n: "Прыжки в приседе", d: "3×10", t: 45 },
        { n: "Скалолаз", d: "3×20", t: 30 }
      ] },
    { id: "w_pull", name: "Верх тела: тяга", level: "Средний", time: "25 мин", equip: "Гантели",
      exercises: [
        { n: "Тяга гантели в наклоне", d: "4×10 на руку", t: 75 },
        { n: "Тяга двух гантелей в наклоне", d: "3×12", t: 60 },
        { n: "Сгибания на бицепс", d: "3×12", t: 60 },
        { n: "Молотковые сгибания", d: "3×10", t: 60 },
        { n: "Супермен", d: "3×12", t: 45 }
      ] }
  ];

  var FOODS = [
    { n: "2 яйца", kcal: 155, p: 13, f: 11, c: 1 },
    { n: "Куриная грудка 150 г", kcal: 248, p: 46, f: 5, c: 0 },
    { n: "Тарелка риса", kcal: 300, p: 6, f: 1, c: 66 },
    { n: "Овсянка на молоке", kcal: 220, p: 8, f: 6, c: 32 },
    { n: "Банан", kcal: 105, p: 1, f: 0, c: 27 },
    { n: "Протеиновый коктейль", kcal: 130, p: 25, f: 2, c: 4 },
    { n: "Яблоко", kcal: 80, p: 0, f: 0, c: 20 },
    { n: "2 куска хлеба", kcal: 160, p: 5, f: 2, c: 30 },
    { n: "Сыр 30 г", kcal: 110, p: 7, f: 9, c: 0 },
    { n: "Говядина 150 г", kcal: 310, p: 39, f: 17, c: 0 },
    { n: "Лосось 150 г", kcal: 310, p: 34, f: 19, c: 0 },
    { n: "Салат овощной", kcal: 90, p: 2, f: 5, c: 9 },
    { n: "Тарелка пасты", kcal: 380, p: 12, f: 6, c: 68 },
    { n: "Картошка 200 г", kcal: 160, p: 4, f: 0, c: 36 },
    { n: "Стакан молока", kcal: 120, p: 8, f: 5, c: 11 },
    { n: "Шоколадка 40 г", kcal: 210, p: 3, f: 12, c: 24 }
  ];

  /* ---------- Рендер ---------- */

  function renderHome() {
    if (!state || !state.targets) return;
    var t = state.targets, td = state.today;
    $("kcalGoal").textContent = t.kcal;
    $("kcalNow").textContent = td.kcal;
    var ratio = Math.min(1, td.kcal / t.kcal);
    var C = 2 * Math.PI * 52;
    $("ringKcal").style.strokeDashoffset = C * (1 - ratio);
    if (ratio >= 1) $("ringKcal").style.stroke = "#c96a72";

    $("protGoal").textContent = t.protein; $("protNow").textContent = td.protein;
    $("fatGoal").textContent = t.fat; $("fatNow").textContent = td.fat;
    $("carbGoal").textContent = t.carbs; $("carbNow").textContent = td.carb;
    $("waterGoal").textContent = t.water;
    $("waterNow").textContent = td.water_ml;
    $("waterFill").style.width = Math.min(100, (td.water_ml / t.water) * 100) + "%";

    var list = $("mealList");
    if (!td.meals.length) {
      list.innerHTML = '<div class="empty">Пока ничего. Нажми, чтобы добавить!</div>';
    } else {
      list.innerHTML = td.meals.slice(-4).map(function (m) {
        return '<div class="meal-item"><span>' + esc(m.name) + '</span><span class="kcal">' +
          Math.round(m.kcal) + ' ккал</span></div>';
      }).join("");
    }
    $("streakBadge").textContent = "Стрик " + (state.streak || 0);
    renderPlanChip();
    renderMealFull();
  }

  function renderPlanChip() {
    var chip = $("planChip");
    if (!plan) { chip.hidden = true; return; }
    chip.hidden = false;
    if (plan.is_premium) {
      var days = Math.max(1, Math.ceil((plan.premium_until - Date.now() / 1000) / 86400));
      chip.textContent = "PRO · " + days + " дн";
    } else {
      chip.textContent = "PRO";
    }
  }

  function renderMealFull() {
    if (!state || !state.today) return;
    var box = $("mealFull");
    if (!box) return;
    var ms = state.today.meals || [];
    if (!ms.length) {
      box.innerHTML = '<div class="empty">Пока ничего не добавлено</div>';
      return;
    }
    box.innerHTML = '<div class="card-title">Съедено сегодня</div>' + ms.slice().reverse().map(function (m) {
      return '<div class="meal-item"><span>' + esc(m.name) + '</span><span class="meal-right"><span class="kcal">' +
        Math.round(m.kcal) + ' ккал</span><button class="meal-del" data-del="' + m.id + '">×</button></span></div>';
    }).join("");
    box.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        api("/meal_delete", { id: +b.dataset.del })
          .then(function (r) { state.today = r.today; haptic(true); renderHome(); })
          .catch(onErr);
      });
    });
  }

  function renderWorkouts() {
    var box = $("workoutList");
    box.innerHTML = WORKOUTS.map(function (w, i) {
      return '<div class="card wo-card" data-wo="' + i + '">' +
        '<div class="tags"><span class="tag">' + esc(w.level) + '</span>' +
        '<span class="tag g2">' + esc(w.equip) + '</span></div>' +
        '<b>' + esc(w.name) + '</b>' +
        '<div class="meta">' + esc(w.time) + ' · ' + w.exercises.length + ' упражнений</div>' +
        '</div>';
    }).join("");
    box.querySelectorAll("[data-wo]").forEach(function (el) {
      el.addEventListener("click", function () { haptic(true); openWorkout(WORKOUTS[+el.dataset.wo]); });
    });
  }

  var playerTimer = null;
  function openWorkout(w) {
    var box = $("workoutPlayer");
    var list = $("workoutList");
    list.hidden = true;
    box.hidden = false;
    var done = {};
    var started = Date.now();
    var restLeft = 0;

    function html() {
      var doneCount = Object.keys(done).length;
      var items = w.exercises.map(function (ex, i) {
        return '<div class="ex-item ' + (done[i] ? "done" : "") + '" data-ex="' + i + '">' +
          '<span>' + esc(ex.n) + '</span><span class="reps">' + esc(ex.d) + "</span></div>";
      }).join("");
      box.innerHTML =
        '<div class="card">' +
        '<div class="card-title">' + esc(w.name) + ' <span class="hint">(' + doneCount + "/" + w.exercises.length + ')</span></div>' +
        '<div id="exWrap">' + items + "</div>" +
        '<div class="timer-big" id="restTimer"></div>' +
        '<button class="btn ghost wide" id="btnRest" style="margin-top:6px">Отдых 60 сек</button>' +
        '<button class="btn primary wide" id="btnFinish"' + (doneCount ? "" : " disabled") + ">Завершить тренировку</button>" +
        '<button class="btn ghost wide" id="btnBack" style="margin-top:8px">← Назад</button>' +
        "</div>";

      box.querySelectorAll("[data-ex]").forEach(function (el) {
        el.addEventListener("click", function () {
          var i = +el.dataset.ex;
          done[i] = !done[i];
          haptic(true);
          html();
        });
      });
      box.querySelector("#btnBack").addEventListener("click", function () { stopTimer(); closePlayer(); });
      box.querySelector("#btnRest").addEventListener("click", startRest);
      box.querySelector("#btnFinish").addEventListener("click", function () {
        stopTimer();
        var minutes = Math.max(1, Math.round((Date.now() - started) / 60000));
        api("/workout", { wid: w.id, minutes: minutes })
          .then(function (r) {
            state.streak = r.streak;
            state.workout_days = r.workout_days;
            haptic(true);
            toast("Тренировка записана. Стрик: " + r.streak);
            closePlayer();
            renderHome();
            renderProgress();
          })
          .catch(onErr);
      });
    }

    function startRest() {
      stopTimer();
      restLeft = 60;
      var el = box.querySelector("#restTimer");
      playerTimer = setInterval(function () {
        restLeft--;
        if (el) el.textContent = "Отдых: " + restLeft + " сек";
        if (restLeft <= 0) {
          stopTimer();
          haptic(true);
          if (el) el.textContent = "Погнали";
        }
      }, 1000);
    }

    function stopTimer() { if (playerTimer) { clearInterval(playerTimer); playerTimer = null; } }
    function closePlayer() { box.hidden = true; box.innerHTML = ""; list.hidden = false; }

    html();
  }

  function renderProgress() {
    if (!state || !state.weights) return;
    var ws = state.weights.slice().reverse();
    var svg = $("weightChart");
    if (ws.length < 2) {
      svg.innerHTML = '<text x="160" y="75" fill="#8b8f98" font-size="12" text-anchor="middle">Запиши вес минимум 2 раза — появится график</text>';
      $("weightStats").innerHTML = "";
    } else {
      var vals = ws.map(function (w) { return w.kg; });
      var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
      var span = Math.max(0.5, max - min);
      var pts = ws.map(function (w, i) {
        var x = 10 + (300 * i) / (ws.length - 1);
        var y = 120 - ((w.kg - min) / span) * 100;
        return x.toFixed(1) + "," + y.toFixed(1);
      });
      svg.innerHTML =
        '<polyline points="' + pts.join(" ") + '" fill="none" stroke="#a9aeb8" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>' +
        pts.map(function (p) {
          var xy = p.split(",");
          return '<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="3.5" fill="#6e7683"/>';
        }).join("");
      var diff = (vals[vals.length - 1] - vals[0]).toFixed(1);
      $("weightStats").innerHTML =
        "<span>Старт: <b>" + vals[0] + "</b> кг</span>" +
        "<span>Сейчас: <b>" + vals[vals.length - 1] + "</b> кг</span>" +
        "<span>Изменение: <b>" + (diff > 0 ? "+" : "") + diff + "</b> кг</span>";
    }

    var days = new Set(state.workout_days || []);
    var heat = $("calHeat");
    var cells = "";
    var d = new Date();
    for (var i = 13; i >= 0; i--) {
      var dd = new Date(d.getTime() - i * 86400000).toISOString().slice(0, 10);
      cells += '<div class="cell' + (days.has(dd) ? " on" : "") + '"></div>';
    }
    heat.innerHTML = cells;
    $("streakInfo").textContent = "Стрик: " + (state.streak || 0) + " дн. Серый квадрат — была тренировка.";
    if (state.profile) {
      var p = state.profile, t = state.targets;
      var goalName = { lose: "похудение", keep: "поддержание", gain: "набор массы" }[p.goal] || p.goal;
      $("profileSummary").innerHTML =
        esc((p.sex === "male" ? "Мужчина" : "Женщина") + ", " + p.age + " лет · " +
            p.height + " см · " + p.weight + " кг · цель: " + goalName) +
        "<br>Норма: <b>" + t.kcal + " ккал</b> · Б " + t.protein + " / Ж " + t.fat + " / У " + t.carbs +
        " · вода " + t.water + " мл · ИМТ " + t.bmi;
    }
  }

  function renderQuickFoods() {
    $("quickFoods").innerHTML = FOODS.map(function (f, i) {
      return '<button class="chip" data-food="' + i + '">' + esc(f.n) + " · " + f.kcal + "</button>";
    }).join("");
    $("quickFoods").querySelectorAll("[data-food]").forEach(function (el) {
      el.addEventListener("click", function () {
        var f = FOODS[+el.dataset.food];
        api("/meal", f)
          .then(function (r) {
            state.today = r.today;
            haptic(true);
            toast(f.n + " — добавлено");
            renderHome();
          })
          .catch(onErr);
      });
    });
  }

  /* ---------- Навигация ---------- */

  function showView(name) {
    document.querySelectorAll(".view").forEach(function (p) { p.hidden = true; p.classList.remove("active"); });
    var v = $("view-" + name);
    v.hidden = false;
    v.classList.add("active");
    document.querySelectorAll(".tab").forEach(function (t) {
      t.classList.toggle("active", t.dataset.tab === name);
    });
    $("viewTitle").textContent = VIEW_TITLES[name] || "Fitness Coach";
    if (name === "progress") renderProgress();
    if (name === "paywall") renderPaywall();
    if (name === "workout" && $("workoutPlayer").hidden) renderWorkouts();
    window.scrollTo(0, 0);
  }

  document.querySelectorAll(".tab").forEach(function (t) {
    t.addEventListener("click", function () { haptic(true); showView(t.dataset.tab); });
  });
  document.querySelectorAll("[data-go]").forEach(function (t) {
    t.addEventListener("click", function () { haptic(true); showView(t.dataset.go); });
  });

  /* ---------- Онбординг (4 шага) ---------- */

  var obStep = 0;
  var OB_STEPS = 4;
  var ob = { sex: "male", goal: "keep", activity: 1.375 };

  function obShow(step) {
    document.querySelectorAll(".ob-step").forEach(function (s) {
      s.hidden = +s.dataset.step !== step;
    });
    $("obBack").hidden = step === 0;
    $("obProg").style.width = ((step + 1) / OB_STEPS * 100) + "%";
    $("obCount").textContent = (step + 1) + " / " + OB_STEPS;
    $("obNext").textContent = step === OB_STEPS - 1 ? "Погнали" : "Далее";
  }

  function segSelect(id, key, cast) {
    var box = $(id);
    box.querySelectorAll("button").forEach(function (b) {
      b.addEventListener("click", function () {
        box.querySelectorAll("button").forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        ob[key] = cast ? cast(b.dataset.v) : b.dataset.v;
        haptic(true);
      });
    });
  }
  segSelect("obSex", "sex");
  segSelect("obActivity", "activity", parseFloat);
  document.querySelector(".goal-grid").querySelectorAll("button").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll(".goal-grid button").forEach(function (x) { x.classList.remove("active"); });
      b.classList.add("active");
      ob.goal = b.dataset.v;
      haptic(true);
    });
  });

  $("obNext").addEventListener("click", function () {
    if (obStep === 1) {
      var age = parseInt($("obAge").value, 10);
      var h = parseFloat($("obHeight").value);
      var w = parseFloat($("obWeight").value);
      if (!age || !h || !w) { toast("Заполни возраст, рост и вес"); return; }
      ob.age = age; ob.height = h; ob.weight = w;
      obStep = 2;
      obShow(2);
    } else if (obStep === OB_STEPS - 1) {
      var btn = $("obNext");
      btn.disabled = true;
      btn.textContent = "Считаю план…";
      api("/profile", ob)
        .then(function (r) {
          state = r;
          chatHistory = [];
          showApp();
          btn.disabled = false;
          obStep = 0;
          obShow(0);
        })
        .catch(function (e) {
          toast(e.message);
          btn.disabled = false;
          btn.textContent = "Погнали";
        });
    } else {
      obStep++;
      obShow(obStep);
    }
  });

  $("obBack").addEventListener("click", function () {
    if (obStep > 0) { obStep--; obShow(obStep); }
  });

  $("btnReprofile").addEventListener("click", function () {
    $("app").hidden = true;
    $("onboarding").hidden = false;
    obStep = 0;
    obShow(0);
    if (state && state.profile) {
      $("obAge").value = state.profile.age;
      $("obHeight").value = state.profile.height;
      $("obWeight").value = state.profile.weight;
    }
  });

  /* ---------- Главная ---------- */

  document.querySelectorAll("[data-water]").forEach(function (b) {
    b.addEventListener("click", function () {
      api("/water", { ml: +b.dataset.water })
        .then(function (r) {
          state.today = r.today;
          haptic(true);
          renderHome();
        })
        .catch(onErr);
    });
  });

  $("aiAdd").addEventListener("click", function () {
    var desc = $("aiDesc").value.trim();
    if (!desc) { toast("Опиши, что ты съел"); return; }
    var btn = $("aiAdd");
    btn.disabled = true; btn.textContent = "…";
    api("/meal_ai", { desc: desc })
      .then(function (r) {
        state.today = r.today;
        $("aiDesc").value = "";
        toast(r.meal.name + ": " + Math.round(r.meal.kcal) + " ккал");
        renderHome();
      })
      .catch(function (e) { if (e.code === "premium_required") { showView("paywall"); return; } toast(e.message, 3000); })
      .finally(function () { btn.disabled = false; btn.textContent = "Добавить"; });
  });

  $("aiPhoto").addEventListener("change", function () {
    var file = this.files && this.files[0];
    this.value = "";
    if (!file) return;
    toast("Анализирую фото…", 4000);
    var fd = new FormData();
    fd.append("photo", file);
    api("/meal_photo", fd, true)
      .then(function (r) {
        state.today = r.today;
        toast(r.meal.name + ": " + Math.round(r.meal.kcal) + " ккал");
        renderHome();
      })
      .catch(function (e) { if (e.code === "premium_required") { showView("paywall"); return; } toast(e.message, 3000); });
  });

  $("mAdd").addEventListener("click", function () {
    var meal = {
      name: $("mName").value.trim() || "Еда",
      kcal: parseFloat($("mKcal").value) || 0,
      protein: parseFloat($("mProt").value) || 0,
      fat: parseFloat($("mFat").value) || 0,
      carb: parseFloat($("mCarb").value) || 0
    };
    if (!meal.kcal) { toast("Укажи хотя бы калории"); return; }
    api("/meal", meal)
      .then(function (r) {
        state.today = r.today;
        ["mName", "mKcal", "mProt", "mFat", "mCarb"].forEach(function (id) { $(id).value = ""; });
        haptic(true);
        toast("Добавлено");
        renderHome();
      })
      .catch(onErr);
  });

  /* ---------- Тренер ---------- */

  function chatSend(text) {
    var input = $("chatText");
    var msg = (text || input.value).trim();
    if (!msg) return;
    if (!text) input.value = "";
    var chat = $("chat");
    chat.insertAdjacentHTML("beforeend", '<div class="msg user">' + esc(msg) + "</div>");
    chat.insertAdjacentHTML("beforeend", '<div class="msg model typing">Печатает…</div>');
    chat.scrollTop = chat.scrollHeight;
    api("/coach", { message: msg, history: chatHistory })
      .then(function (r) {
        chat.querySelector(".typing").remove();
        chat.insertAdjacentHTML("beforeend", '<div class="msg model">' + esc(r.answer) + "</div>");
        chatHistory.push({ role: "user", content: msg });
        chatHistory.push({ role: "model", content: r.answer });
        chatHistory = chatHistory.slice(-10);
        chat.scrollTop = chat.scrollHeight;
      })
      .catch(function (e) {
        var tp = chat.querySelector(".typing");
        if (tp) tp.remove();
        if (e.code === "premium_required") {
          chat.insertAdjacentHTML("beforeend",
            '<div class="msg model">ИИ-тренер доступен по подписке PRO</div>');
          showView("paywall");
        } else {
          chat.insertAdjacentHTML("beforeend", '<div class="msg model">' + esc(e.message) + "</div>");
        }
        chat.scrollTop = chat.scrollHeight;
      });
  }
  $("chatSend").addEventListener("click", function () { chatSend(); });
  $("chatText").addEventListener("keydown", function (e) {
    if (e.key === "Enter") chatSend();
  });
  document.querySelectorAll(".chat-suggests [data-q]").forEach(function (b) {
    b.addEventListener("click", function () { haptic(true); chatSend(b.dataset.q); });
  });

  /* ---------- Прогресс ---------- */

  $("wAdd").addEventListener("click", function () {
    var kg = parseFloat($("wInput").value);
    if (!kg) { toast("Введи вес"); return; }
    api("/weight", { kg: kg })
      .then(function (r) {
        state.weights = r.weights;
        var p = state.profile;
        if (p) p.weight = kg;
        haptic(true);
        $("wInput").value = "";
        toast("Вес записан");
        renderProgress();
      })
      .catch(onErr);
  });

  /* ---------- Подписка PRO ---------- */

  function renderPaywall() {
    if (!plan) return;
    var btn = $("subBtn");
    if (plan.is_premium) {
      var days = Math.max(1, Math.ceil((plan.premium_until - Date.now() / 1000) / 86400));
      $("planTitle").textContent = "PRO активен";
      $("planDesc").textContent = "Осталось " + days + " дн. Подписка не автопродлевается — продли, когда закончится.";
      btn.hidden = true;
      $("subHint").textContent = "Спасибо, что поддерживаешь проект.";
    } else {
      if (plan.premium_until) {
        $("planTitle").textContent = "Пробный период закончился";
        $("planDesc").textContent = "Дневник, вода, тренировки и вес остаются бесплатными. ИИ-функции — в PRO.";
      } else {
        $("planTitle").textContent = "Fitness Coach PRO";
        $("planDesc").textContent = "ИИ-тренер, калории по фото и описанию. Первые 7 дней бесплатно, дальше — по подписке.";
      }
      btn.hidden = false;
      btn.textContent = "Подключить PRO — " + plan.price_stars + " Stars / 30 дней";
      $("subHint").textContent = "Оплата через Telegram Stars. Счёт придёт в чат с ботом.";
    }
  }

  $("subBtn").addEventListener("click", function () {
    var btn = $("subBtn");
    btn.disabled = true;
    api("/subscribe", {})
      .then(function () {
        haptic(true);
        toast("Счёт отправлен в чат с ботом — оплати там");
      })
      .catch(function (e) { toast(e.message); })
      .finally(function () { btn.disabled = false; });
  });

  /* ---------- Инициализация ---------- */

  function showApp() {
    $("loading").hidden = true;
    $("agreement").hidden = true;
    $("onboarding").hidden = true;
    $("app").hidden = false;
    $("todayDate").textContent = new Date().toLocaleDateString("ru-RU", {
      weekday: "long", day: "numeric", month: "long"
    });
    renderHome();
    renderWorkouts();
    renderQuickFoods();
    renderProgress();
    showView("home");
  }

  function showOnboarding() {
    $("loading").hidden = true;
    $("onboarding").hidden = false;
    obShow(0);
  }

  function showAgreement() {
    $("loading").hidden = true;
    $("agreement").hidden = false;
  }

  $("agreeBtn").addEventListener("click", function () {
    var btn = $("agreeBtn");
    btn.disabled = true;
    api("/agree", {})
      .then(function (r) {
        plan = r.plan;
        haptic(true);
        $("agreement").hidden = true;
        if (state && state.profile) {
          showApp();
        } else {
          showOnboarding();
        }
      })
      .catch(function (e) {
        btn.disabled = false;
        toast(e.message);
      });
  });

  api("/state", {})
    .then(function (r) {
      plan = (r && r.plan) || null;
      if (plan && plan.agreed) {
        if (r && r.profile) {
          state = r;
          showApp();
        } else {
          showOnboarding();
        }
      } else {
        if (r && r.profile) pendingState = r;
        showAgreement();
      }
    })
    .catch(function (e) {
      $("loading").innerHTML =
        '<div class="logo-mark">FC</div><p class="hint" style="text-align:center;max-width:280px">' +
        "Открой приложение через бота в Telegram (кнопка «Открыть приложение»).<br><br>" +
        esc(e.message) + "</p>";
    });
})();

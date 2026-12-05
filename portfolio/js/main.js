document.addEventListener("DOMContentLoaded", function () {
  var year = document.querySelector("[data-year]");
  if (year) {
    year.textContent = new Date().getFullYear();
  }

  var progressBar = document.getElementById("progress");
  var updateProgress = function () {
    if (!progressBar) return;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var value = max > 0 ? (window.scrollY / max) * 100 : 0;
    progressBar.style.width = value + "%";
  };
  window.addEventListener("scroll", updateProgress, { passive: true });
  updateProgress();

  var themeToggle = document.getElementById("themeToggle");
  var applyTheme = function (theme) {
    document.documentElement.setAttribute("data-theme", theme);
    if (themeToggle) {
      themeToggle.textContent = theme === "dark" ? "☀" : "☾";
    }
  };
  var savedTheme = null;
  try {
    savedTheme = localStorage.getItem("theme");
  } catch (e) {}
  if (savedTheme === "dark" || savedTheme === "light") {
    applyTheme(savedTheme);
  }
  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var current = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(current);
      try {
        localStorage.setItem("theme", current);
      } catch (e) {}
    });
  }

  var typeTarget = document.getElementById("typeText");
  if (typeTarget) {
    var words = [
      "Telegram-боты",
      "сайты под ключ",
      "логотипы",
      "монтаж видео",
      "ИИ-автоматизацию"
    ];
    var wordIndex = 0;
    var charIndex = 0;
    var deleting = false;

    var tick = function () {
      var word = words[wordIndex];
      if (!deleting) {
        charIndex++;
        typeTarget.textContent = word.slice(0, charIndex);
        if (charIndex === word.length) {
          deleting = true;
          setTimeout(tick, 1600);
          return;
        }
        setTimeout(tick, 90);
      } else {
        charIndex--;
        typeTarget.textContent = word.slice(0, charIndex);
        if (charIndex === 0) {
          deleting = false;
          wordIndex = (wordIndex + 1) % words.length;
          setTimeout(tick, 300);
          return;
        }
        setTimeout(tick, 45);
      }
    };
    tick();
  }

  var counters = document.querySelectorAll("[data-count]");
  var counted = new Set();

  var animateCounter = function (el) {
    var target = parseInt(el.getAttribute("data-count"), 10);
    var suffix = el.getAttribute("data-suffix") || "";
    var duration = 1200;
    var start = null;

    var step = function (timestamp) {
      if (!start) start = timestamp;
      var progress = Math.min((timestamp - start) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.round(target * eased) + suffix;
      if (progress < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  };

  var revealTargets = document.querySelectorAll(".reveal");

  if ("IntersectionObserver" in window && revealTargets.length) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("visible");
          observer.unobserve(entry.target);
          entry.target.querySelectorAll("[data-count]").forEach(function (el) {
            if (!counted.has(el)) {
              counted.add(el);
              animateCounter(el);
            }
          });
        });
      },
      { threshold: 0.12 }
    );
    revealTargets.forEach(function (el) {
      observer.observe(el);
    });
  } else {
    revealTargets.forEach(function (el) {
      el.classList.add("visible");
    });
    counters.forEach(function (el) {
      if (!counted.has(el)) {
        counted.add(el);
        animateCounter(el);
      }
    });
  }

  counters.forEach(function (el) {
    if (!el.closest(".reveal") && !counted.has(el)) {
      counted.add(el);
      animateCounter(el);
    }
  });
});

document.addEventListener("DOMContentLoaded", function () {
  var toTop = document.getElementById("toTop");
  if (toTop) {
    var toggleToTop = function () {
      toTop.classList.toggle("visible", window.scrollY > 500);
    };
    window.addEventListener("scroll", toggleToTop, { passive: true });
    toggleToTop();
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  var orderForm = document.getElementById("orderForm");
  if (orderForm) {
    orderForm.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = document.getElementById("fName").value.trim();
      var type = document.getElementById("fType").value;
      var msg = document.getElementById("fMsg").value.trim();
      var note = document.getElementById("formNote");

      var lines = ["Здравствуйте, Муслим! Хочу заказать:"];
      lines.push("- Услуга: " + type);
      if (name) {
        lines.push("- Имя: " + name);
      }
      if (msg) {
        lines.push("- Задача: " + msg);
      }
      var text = lines.join("\n");

      var done = function () {
        note.textContent = "Заявка скопирована в буфер обмена — вставьте её в открывшийся чат и отправьте.";
        note.classList.add("ok");
        window.open("https://t.me/manager_qx", "_blank", "noopener");
      };

      var fallback = function () {
        note.textContent = "Не удалось скопировать автоматически. Скопируйте текст: " + text;
        note.classList.add("ok");
        window.open("https://t.me/manager_qx", "_blank", "noopener");
      };

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fallback);
      } else {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
          done();
        } catch (e) {
          fallback();
        }
        document.body.removeChild(ta);
      }
    });
  }
});

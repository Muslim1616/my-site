document.addEventListener("DOMContentLoaded", function () {
  var year = document.querySelector("[data-year]");
  if (year) {
    year.textContent = new Date().getFullYear();
  }

  var revealTargets = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window && revealTargets.length) {
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            observer.unobserve(entry.target);
          }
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
  }

  var sections = [];
  document.querySelectorAll("main section[id]").forEach(function (section) {
    sections.push(section);
  });

  if (sections.length) {
    var navLinks = document.querySelectorAll(".nav a");
    var onScroll = function () {
      var current = "";
      var pos = window.scrollY + 140;
      sections.forEach(function (section) {
        if (section.offsetTop <= pos) {
          current = section.id;
        }
      });
      navLinks.forEach(function (link) {
        var href = link.getAttribute("href");
        if (current && href === "#" + current) {
          link.classList.add("active");
        } else if (href && href.indexOf("#") === 0) {
          link.classList.remove("active");
        }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
  }
});

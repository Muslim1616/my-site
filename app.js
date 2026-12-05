/* КлипМейкер — нарезка видео в браузере через ffmpeg.wasm */
(function () {
  "use strict";

  var FFMPEG_VER = "0.12.10";
  var CORE_VER = "0.12.6";

  var FILTERS = {
    vertical: "[0:v]split=2[bg][fg];[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bg];[fg]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]",
    fill: "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p[v]",
    normal: "[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p[v]"
  };

  var $ = function (id) { return document.getElementById(id); };
  var dropzone = $("dropzone"), fileInput = $("fileInput");
  var editor = $("editor"), preview = $("preview");
  var startInput = $("startInput"), endInput = $("endInput");
  var formatSelect = $("formatSelect");
  var btnFirst30 = $("btnFirst30"), btnMiddle = $("btnMiddle"), btnCut = $("btnCut");
  var progressWrap = $("progressWrap"), progressFill = $("progressFill"), progressText = $("progressText");
  var result = $("result"), resultVideo = $("resultVideo");
  var downloadLink = $("downloadLink"), btnReset = $("btnReset");

  var file = null;
  var objectUrl = null;
  var duration = 0;
  var ffmpeg = null;
  var ffmpegLoading = false;
  var busy = false;

  function showProgress(text, ratio) {
    progressWrap.hidden = false;
    progressText.textContent = text;
    var pct = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
    progressFill.style.width = pct + "%";
  }

  function hideProgress() {
    progressWrap.hidden = true;
    progressFill.style.width = "0%";
  }

  function setError(text) {
    progressWrap.hidden = false;
    progressText.textContent = text;
    progressFill.style.width = "0%";
    progressText.style.color = "#ff8a97";
    busy = false;
    btnCut.disabled = false;
    btnCut.textContent = "✂️ Сделать клип";
  }

  function resetErrorStyle() {
    progressText.style.color = "";
  }

  function parseUserTime(str) {
    str = (str || "").trim();
    if (!str) return NaN;
    if (str.indexOf(":") !== -1) {
      var parts = str.split(":");
      var sec = 0;
      for (var i = 0; i < parts.length; i++) {
        var v = parseFloat(parts[i].replace(",", "."));
        if (isNaN(v)) return NaN;
        sec = sec * 60 + v;
      }
      return sec;
    }
    var n = parseFloat(str.replace(",", "."));
    return isNaN(n) ? NaN : n;
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m > 0 ? m + ":" + (s < 10 ? "0" : "") + s : sec + " c";
  }

  function loadFFmpeg() {
    if (ffmpeg) return Promise.resolve(ffmpeg);
    if (ffmpegLoading) return null;
    ffmpegLoading = true;
    var FF = window.FFmpegWASM && window.FFmpegWASM.FFmpeg;
    var util = window.FFmpegUtil;
    if (!FF || !util || !util.toBlobURL) {
      return Promise.reject(new Error("Не удалось загрузить видео-движок. Проверь интернет и обнови страницу."));
    }
    var base = "https://unpkg.com/";
    return Promise.all([
      util.toBlobURL(base + "@ffmpeg/ffmpeg@" + FFMPEG_VER + "/dist/umd/814.ffmpeg.js", "text/javascript"),
      util.toBlobURL(base + "@ffmpeg/core@" + CORE_VER + "/dist/umd/ffmpeg-core.js", "text/javascript"),
      util.toBlobURL(base + "@ffmpeg/core@" + CORE_VER + "/dist/umd/ffmpeg-core.wasm", "application/wasm")
    ]).then(function (urls) {
      ffmpeg = new FF();
      ffmpeg.on("progress", function (e) {
        if (busy && e && typeof e.progress === "number") {
          showProgress("Обрабатываю видео… это может занять пару минут", e.progress);
        }
      });
      return ffmpeg.load({
        classWorkerURL: urls[0],
        coreURL: urls[1],
        wasmURL: urls[2]
      }).then(function () {
        ffmpegLoading = false;
        return ffmpeg;
      });
    }).catch(function (err) {
      ffmpegLoading = false;
      throw err;
    });
  }

  function clearFile() {
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    file = null;
    duration = 0;
  }

  function showDropzone() {
    clearFile();
    editor.hidden = true;
    result.hidden = true;
    dropzone.hidden = false;
    hideProgress();
    resetErrorStyle();
    busy = false;
    btnCut.disabled = false;
    btnCut.textContent = "✂️ Сделать клип";
  }

  function openFile(f) {
    if (!f) return;
    if (f.size > 500 * 1024 * 1024) {
      alert("Файл больше 500 МБ — браузер может не справиться. Возьми видео поменьше или укороти его.");
      return;
    }
    clearFile();
    file = f;
    objectUrl = URL.createObjectURL(f);
    preview.src = objectUrl;
    dropzone.hidden = true;
    editor.hidden = false;
    result.hidden = true;
    hideProgress();
    resetErrorStyle();

    preview.onloadedmetadata = function () {
      duration = preview.duration || 0;
      startInput.value = "0";
      endInput.value = String(Math.round(Math.min(30, duration)));
      if (duration > 0) {
        progressWrap.hidden = false;
        progressText.textContent = "Длина видео: " + fmtTime(duration);
        setTimeout(function () {
          if (!busy) { hideProgress(); resetErrorStyle(); }
        }, 2500);
      }
    };
    preview.onerror = function () {
      setError("Не удалось открыть видео. Попробуй другой файл (лучше MP4).");
    };
  }

  btnFirst30.addEventListener("click", function () {
    startInput.value = "0";
    endInput.value = String(Math.round(Math.min(30, duration || 30)));
  });

  btnMiddle.addEventListener("click", function () {
    var dur = duration || 0;
    if (!dur) return;
    var len = Math.min(30, dur);
    var mid = Math.max(0, (dur - len) / 2);
    startInput.value = String(Math.round(mid));
    endInput.value = String(Math.round(mid + len));
  });

  dropzone.addEventListener("click", function () { fileInput.click(); });
  dropzone.addEventListener("dragover", function (e) {
    e.preventDefault();
    dropzone.classList.add("drag");
  });
  dropzone.addEventListener("dragleave", function () {
    dropzone.classList.remove("drag");
  });
  dropzone.addEventListener("drop", function (e) {
    e.preventDefault();
    dropzone.classList.remove("drag");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener("change", function () {
    if (fileInput.files && fileInput.files[0]) openFile(fileInput.files[0]);
    fileInput.value = "";
  });

  btnCut.addEventListener("click", function () {
    if (busy) return;
    if (!file) { setError("Сначала выбери видео."); return; }

    var start = parseUserTime(startInput.value);
    var end = parseUserTime(endInput.value);
    if (isNaN(start) || start < 0) { setError("Не понял «Начало». Пример: 0, 30 или 1:30"); return; }
    if (isNaN(end) || end <= start) { setError("«Конец» должен быть больше «Начала». Пример: 30 или 1:30"); return; }
    if (duration && end > duration + 1) { setError("Видео длиной " + fmtTime(duration) + " — конец не может быть больше."); return; }
    if (end - start > 180) { setError("За раз можно резать до 3 минут. Для длинного видео сделай несколько клипов подряд."); return; }

    busy = true;
    btnCut.disabled = true;
    resetErrorStyle();
    showProgress("Загружаю видео-движок… (первый раз ~10 секунд)", 0);

    loadFFmpeg().then(function () {
      showProgress("Читаю видео…", 0);
      return window.FFmpegUtil.fetchFile(file);
    }).then(function (data) {
      showProgress("Готовлю обработку…", 0);
      return ffmpeg.writeFile("in." + (file.name.toLowerCase().endsWith(".webm") ? "webm" : "mp4"), data);
    }).then(function () {
      var mode = formatSelect.value;
      var filter = FILTERS[mode] || FILTERS.vertical;
      var args = [
        "-ss", String(start),
        "-to", String(end),
        "-i", "in.mp4",
        "-filter_complex", filter,
        "-map", "[v]",
        "-map", "0:a?",
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-c:a", "aac",
        "-movflags", "+faststart",
        "out.mp4"
      ];
      showProgress("Обрабатываю видео… это может занять пару минут", 0);
      return ffmpeg.exec(args);
    }).then(function (code) {
      if (code !== 0) throw new Error("Ошибка обработки (код " + code + ")");
      return ffmpeg.readFile("out.mp4");
    }).then(function (out) {
      var blob = new Blob([out.buffer], { type: "video/mp4" });
      var url = URL.createObjectURL(blob);
      resultVideo.src = url;
      downloadLink.href = url;
      editor.hidden = true;
      result.hidden = false;
      hideProgress();
      resetErrorStyle();
      busy = false;
      btnCut.disabled = false;
      btnCut.textContent = "✂️ Сделать клип";
      ffmpeg.deleteFile("in.mp4").catch(function () {});
      ffmpeg.deleteFile("out.mp4").catch(function () {});
    }).catch(function (err) {
      var msg = (err && err.message) ? err.message : String(err);
      setError("Не получилось: " + msg + ". Попробуй ещё раз — возможно, видео слишком длинное или тяжёлое.");
    });
  });

  btnReset.addEventListener("click", function () {
    if (resultVideo.src) { URL.revokeObjectURL(resultVideo.src); resultVideo.removeAttribute("src"); }
    preview.removeAttribute("src");
    showDropzone();
  });
})();

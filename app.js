const form = document.querySelector("#chat-form");
const promptInput = document.querySelector("#prompt");
const messagesEl = document.querySelector("#messages");
const welcome = document.querySelector("#welcome");
const sendButton = document.querySelector("#send");
const statusEl = document.querySelector("#status");
const webToggle = document.querySelector("#web-toggle");
const imageModeButton = document.querySelector("#image-mode");
const micButton = document.querySelector("#mic-btn");

let history = [];
let busy = false;
let webSearchEnabled = false;
let imageMode = false;
let recognition = null;
let isListening = false;
let currentPersona = "default";
let attachedFileData = null;
let attachedFileName = "";
let attachedIsImage = false;

const personaSelect = document.createElement("select");
personaSelect.className = "tool-btn";
personaSelect.style.cursor = "pointer";
personaSelect.innerHTML = `
  <option value="default">🤖 شخصية: ذكي وودود</option>
  <option value="coder">💻 شخصية: مبرمج صارم</option>
  <option value="poet">📜 شخصية: شاعر بليغ</option>
  <option value="military">🎖️ شخصية: مساعد عسكري</option>
`;
personaSelect.addEventListener("change", (e) => { currentPersona = e.target.value; });

const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.accept = "image/*,.pdf,.txt,.js,.py,.html,.css,.json,.csv,.md";
fileInput.hidden = true;

const uploadBtn = document.createElement("button");
uploadBtn.type = "button";
uploadBtn.className = "tool-btn";
uploadBtn.textContent = "📎 ارفع صورة أو ملف";
uploadBtn.addEventListener("click", () => fileInput.click());

const previewBox = document.createElement("div");
previewBox.style.cssText = "display:none; align-items:center; gap:10px; padding:8px 12px; margin-bottom:8px; background:rgba(255,255,255,0.08); border-radius:10px;";
const previewImg = document.createElement("img");
previewImg.style.cssText = "width:48px; height:48px; object-fit:cover; border-radius:8px; display:none;";
const previewLabel = document.createElement("span");
previewLabel.style.cssText = "font-size:14px; flex:1;";
const removeFileBtn = document.createElement("button");
removeFileBtn.type = "button";
removeFileBtn.className = "tool-btn";
removeFileBtn.textContent = "❌ إزالة";
removeFileBtn.addEventListener("click", clearAttachedFile);
previewBox.append(previewImg, previewLabel, removeFileBtn);

function clearAttachedFile() {
  attachedFileData = null;
  attachedFileName = "";
  attachedIsImage = false;
  fileInput.value = "";
  previewBox.style.display = "none";
  previewImg.style.display = "none";
  previewImg.src = "";
  previewLabel.textContent = "";
}

fileInput.addEventListener("change", () => {
  const file = fileInput.files && fileInput.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    attachedFileData = reader.result;
    attachedFileName = file.name;
    attachedIsImage = file.type.startsWith("image/");
    if (attachedIsImage) {
      previewImg.src = attachedFileData;
      previewImg.style.display = "block";
      previewLabel.textContent = "🖼️ صورة: " + file.name;
    } else {
      previewImg.style.display = "none";
      previewLabel.textContent = "📄 ملف: " + file.name;
    }
    previewBox.style.display = "flex";
    promptInput.placeholder = "اكتب سؤالك عن الملف أو اضغط إرسال لتحليله...";
    promptInput.focus();
  };
  reader.readAsDataURL(file);
});

if (webToggle && webToggle.parentElement) {
  webToggle.parentElement.append(uploadBtn, fileInput, personaSelect);
}
if (form && form.parentElement) {
  form.parentElement.insertBefore(previewBox, form);
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    if (statusEl) {
      statusEl.textContent = data.configured ? "متصل • ذاكرة ورؤية وملفات" : "أضف مفتاح API للبدء";
      if (!data.configured) statusEl.style.color = "#eab66c";
    }
  } catch {
    if (statusEl) statusEl.textContent = "تعذر الاتصال بالخادم";
  }
}
checkHealth();

function addMessage(role, content, imgSrc = null, fileBadge = "") {
  if (welcome) welcome.hidden = true;
  const row = document.createElement("div");
  row.className = "message " + role;
  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "user" ? "أنت" : "T";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = content;

  if (imgSrc) {
    const img = document.createElement("img");
    img.src = imgSrc;
    img.style.cssText = "max-width:240px; border-radius:10px; margin-top:8px; display:block;";
    bubble.appendChild(img);
  } else if (fileBadge) {
    const badge = document.createElement("div");
    badge.style.cssText = "margin-top:8px; padding:6px 10px; background:rgba(255,255,255,0.1); border-radius:8px; font-size:13px;";
    badge.textContent = "📄 مرفق: " + fileBadge;
    bubble.appendChild(badge);
  }

  row.append(avatar, bubble);
  messagesEl.append(row);
  row.scrollIntoView({ behavior: "smooth", block: "end" });
  return { row, bubble };
}

function addImageResult(src) {
  const item = addMessage("assistant", "تم إنشاء الصورة:");
  const img = document.createElement("img");
  img.className = "generated-image";
  img.src = src;
  img.alt = "صورة تم توليدها بواسطة Trex_ai";

  const downloadBtn = document.createElement("a");
  downloadBtn.href = src;
  downloadBtn.download = "Trex_ai_" + Date.now() + ".png";
  downloadBtn.className = "tool-btn";
  downloadBtn.style.cssText = "display:inline-block; margin-top:10px; text-decoration:none;";
  downloadBtn.textContent = "⬇️ تنزيل الصورة";

  item.bubble.append(document.createElement("br"), img, document.createElement("br"), downloadBtn);
}

async function generateImage(prompt) {
  if (busy) return;
  busy = true;
  if (sendButton) sendButton.disabled = true;
  const pending = addMessage("assistant", "🎨 جارٍ إنشاء الصورة...");
  try {
    const response = await fetch("/api/images", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "فشل توليد الصورة.");
    pending.row.remove();
    addImageResult(data.image);
  } catch (error) {
    pending.bubble.textContent = "تعذّر توليد الصورة: " + error.message;
  } finally {
    busy = false;
    if (sendButton) sendButton.disabled = false;
    promptInput.focus();
  }
}

function speakText(text, button) {
  if (!text || !("speechSynthesis" in window)) return;
  if (window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    button.textContent = "🔊 استمع للإجابة";
    return;
  }
  const cleanText = text.replace(/[*#_`~>]/g, "").replace(/Trex_ai/gi, "تريكس");
  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.lang = /[\u0600-\u06FF]/.test(cleanText) ? "ar-SA" : "en-US";
  button.textContent = "⏹️ إيقاف الصوت";
  utterance.onend = () => { button.textContent = "🔊 استمع للإجابة"; };
  utterance.onerror = () => { button.textContent = "🔊 استمع للإجابة"; };
  window.speechSynthesis.speak(utterance);
}

async function sendMessage(text) {
  const content = text.trim();
  if ((!content && !attachedFileData) || busy) return;

  if (imageMode && !attachedFileData) {
    imageMode = false;
    if (imageModeButton) {
      imageModeButton.classList.remove("active");
      imageModeButton.textContent = "🎨 توليد صورة";
    }
    promptInput.value = "";
    addMessage("user", "🎨 " + content);
    await generateImage(content);
    return;
  }

  const fileToSend = attachedFileData;
  const fileNameToSend = attachedFileName;
  const isImg = attachedIsImage;
  const displayQuestion = content || (isImg ? "حلل هذه الصورة واشرح محتواها بالتفصيل." : "اقرأ هذا الملف ولخّصه واشرح محتواه.");
  clearAttachedFile();

  busy = true;
  if (sendButton) sendButton.disabled = true;
  promptInput.value = "";
  promptInput.style.height = "auto";
  promptInput.placeholder = "اكتب رسالتك إلى Trex_ai...";
  addMessage("user", displayQuestion, isImg ? fileToSend : null, !isImg ? fileNameToSend : "");
  history.push({ role: "user", content: displayQuestion });

  const pending = addMessage("assistant", fileToSend ? "📂 Trex_ai يقرأ ويحلل المرفق..." : (webSearchEnabled ? "🌐 أبحث في الويب..." : "Trex_ai يفكر..."));
  pending.bubble.classList.add("typing");

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: history,
        webSearch: webSearchEnabled,
        persona: currentPersona,
        fileData: fileToSend,
        fileName: fileNameToSend
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "حدث خطأ.");
    pending.bubble.textContent = data.answer || data.reply;
    pending.bubble.classList.remove("typing");
    history.push({ role: "assistant", content: data.answer || data.reply });

    const speakButton = document.createElement("button");
    speakButton.type = "button";
    speakButton.className = "tool-btn";
    speakButton.textContent = "🔊 استمع للإجابة";
    speakButton.addEventListener("click", () => speakText(data.answer || data.reply, speakButton));
    pending.bubble.append(document.createElement("br"), speakButton);
  } catch (error) {
    pending.bubble.textContent = "تعذّر إكمال الطلب: " + error.message;
    pending.bubble.classList.remove("typing");
    history.pop();
  } finally {
    busy = false;
    if (sendButton) sendButton.disabled = false;
    promptInput.focus();
  }
}

if (form) form.addEventListener("submit", (e) => { e.preventDefault(); sendMessage(promptInput.value); });
if (promptInput) {
  promptInput.addEventListener("input", () => {
    promptInput.style.height = "auto";
    promptInput.style.height = Math.min(promptInput.scrollHeight, 180) + "px";
  });
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
}

if (webToggle) {
  webToggle.addEventListener("click", () => {
    webSearchEnabled = !webSearchEnabled;
    webToggle.classList.toggle("active", webSearchEnabled);
    webToggle.textContent = webSearchEnabled ? "🌐 بحث مباشر: مفعّل" : "🌐 بحث مباشر: متوقف";
  });
}

if (imageModeButton) {
  imageModeButton.addEventListener("click", () => {
    imageMode = !imageMode;
    imageModeButton.classList.toggle("active", imageMode);
    imageModeButton.textContent = imageMode ? "🎨 اكتب وصف الصورة ثم إرسال" : "🎨 توليد صورة";
    promptInput.placeholder = imageMode ? "صف الصورة..." : "اكتب رسالتك إلى Trex_ai...";
    promptInput.focus();
  });
}

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (micButton) {
  micButton.addEventListener("click", () => {
    if (!SpeechRecognition) return alert("متصفحك لا يدعم التعرف على الصوت.");
    if (isListening && recognition) return recognition.stop();
    recognition = new SpeechRecognition();
    recognition.lang = "ar-JO";
    recognition.interimResults = true;
    const baseText = promptInput.value ? promptInput.value + " " : "";
    recognition.onstart = () => { isListening = true; micButton.textContent = "⏹️ إيقاف"; micButton.classList.add("active"); };
    recognition.onresult = (e) => {
      let t = "";
      for (let i = e.resultIndex; i < e.results.length; i++) t += e.results[i][0].transcript;
      promptInput.value = baseText + t;
    };
    recognition.onend = () => { isListening = false; micButton.textContent = "🎙️ تحدث"; micButton.classList.remove("active"); };
    recognition.onerror = () => { isListening = false; micButton.textContent = "🎙️ تحدث"; micButton.classList.remove("active"); };
    recognition.start();
  });
}
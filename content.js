// 이 확장 프로그램이 한 페이지에 두 번 실행되는 걸 막는 안전장치입니다.
if (!window.__cgptTutorialInjected) {
  window.__cgptTutorialInjected = true;

  // 후보 선택자 목록 중, 화면에 실제로 보이는(크기가 0이 아닌) 첫 번째 요소를 찾습니다.
  function queryFirstVisible(selectors) {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return el;
      }
    }
    return null;
  }

  // 왼쪽 사이드바 "Recents" 아래의 첫 번째 대화 항목을 찾습니다.
  // 실제 대화 링크는 href가 "/c/..." 형태로 시작합니다 (New chat 같은 메뉴는 제외됨).
  function findFirstHistoryItem() {
    return document.querySelector('a[data-sidebar-item="true"][href^="/c/"]');
  }

  // "점 3개" 버튼이 나타날 위치(항목의 오른쪽 끝)를 가상 사각형으로 반환합니다.
  // 실제 버튼은 마우스를 올려야만 보이는 숨김 요소라, 직접 찾으면 크기가 0이라
  // 위치 계산이 불가능합니다. 그래서 항목 자체의 오른쪽 끝 좌표를 대신 씁니다.
  function findHistoryItemOptionsButton() {
    const item = findFirstHistoryItem();
    if (!item) return null;
    const rect = item.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const size = Math.min(rect.height - 4, 28);
    const virtualRect = {
      top: rect.top + (rect.height - size) / 2,
      left: rect.right - size - 6,
      right: rect.right - 6,
      bottom: rect.top + (rect.height + size) / 2,
      width: size,
      height: size
    };
    return { getBoundingClientRect: () => virtualRect };
  }

  // 사이드바 메뉴 중 텍스트가 정확히 일치하는 항목(예: "이미지")을 찾습니다.
  function findSidebarItemByText(labels) {
    const candidates = document.querySelectorAll('a, button');
    for (const el of candidates) {
      const label = el.textContent.trim();
      if (labels.includes(label)) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return el;
      }
    }
    return null;
  }

  // 순서대로 안내할 단계입니다.
  // find: 그 단계에서 가리킬 요소를 찾는 함수 (못 찾으면 null 반환 → 화살표 숨김)
  // text: 화살표 옆에 보여줄 설명 문구
  const STEPS = [
    {
      find: () => queryFirstVisible(['#prompt-textarea', 'div[contenteditable="true"]']),
      text: "Type your prompt here. Feel free to ask anything you'd like."
    },
    {
      find: () => queryFirstVisible(['[data-testid="send-button"]', 'button[aria-label*="Send" i]']),
      text: "Once you're done typing, click this button to send it."
    },
    {
      find: findFirstHistoryItem,
      text: "This is where your recent chats appear."
    },
    {
      find: findHistoryItemOptionsButton,
      text: "Hover over a chat and click the three-dot icon on the right."
    },
    {
      find: () => queryFirstVisible(['[role="menu"]']),
      text: "From here, you can pin a chat or rename its title."
    },
    {
      find: () => findSidebarItemByText(['Images', 'Image']),
      text: "Here you can create and edit images with AI. Try generating one in a style you like."
    }
  ];

  let currentStepIndex = 0;
  let rafId = null;

  // ChatGPT 페이지 스타일과 우리 UI 스타일이 서로 섞이지 않도록,
  // 별도의 격리된 공간(Shadow DOM)을 만들어서 그 안에만 그림을 그립니다.
  const host = document.createElement("div");
  host.style.cssText = "position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      .hl {
        position: fixed;
        border: 3px solid #10a37f;
        border-radius: 10px;
        pointer-events: none;
      }
      .tt {
        position: fixed;
        max-width: 260px;
        background: #202123;
        color: #fff;
        padding: 14px 16px;
        border-radius: 10px;
        font-family: -apple-system, "Segoe UI", sans-serif;
        font-size: 14px;
        line-height: 1.5;
        box-shadow: 0 4px 16px rgba(0,0,0,0.35);
        pointer-events: auto;
      }
      .arrow {
        position: absolute;
        width: 0;
        height: 0;
        border-left: 8px solid transparent;
        border-right: 8px solid transparent;
      }
      .arrow.up { border-bottom: 8px solid #202123; top: -8px; }
      .arrow.down { border-top: 8px solid #202123; bottom: -8px; }
      .indicator { font-size: 11px; opacity: 0.6; margin-bottom: 6px; }
      .text { margin-bottom: 12px; }
      .controls { display: flex; justify-content: flex-end; gap: 8px; }
      .btn {
        background: #10a37f;
        color: #fff;
        border: none;
        padding: 6px 14px;
        border-radius: 6px;
        font-size: 13px;
        cursor: pointer;
      }
      .btn:hover { background: #0d8c6d; }
      .btn.secondary { background: transparent; color: #ccc; border: 1px solid #555; }
      .btn:disabled { opacity: 0.4; cursor: default; }
    </style>
    <div class="hl" id="hl"></div>
    <div class="tt" id="tt">
      <div class="arrow" id="arrow"></div>
      <div class="indicator" id="indicator"></div>
      <div class="text" id="text"></div>
      <div class="controls">
        <button class="btn secondary" id="prev">Back</button>
        <button class="btn" id="next">Next</button>
      </div>
    </div>
  `;

  const hl = shadow.getElementById("hl");
  const tt = shadow.getElementById("tt");
  const arrow = shadow.getElementById("arrow");
  const indicatorEl = shadow.getElementById("indicator");
  const textEl = shadow.getElementById("text");
  const prevBtn = shadow.getElementById("prev");
  const nextBtn = shadow.getElementById("next");

  // 대상 버튼의 화면 좌표를 기준으로 화살표 + 설명 박스 위치를 다시 계산합니다.
  function positionOverlay(rect) {
    const pad = 4;
    hl.style.top = rect.top - pad + "px";
    hl.style.left = rect.left - pad + "px";
    hl.style.width = rect.width + pad * 2 + "px";
    hl.style.height = rect.height + pad * 2 + "px";

    const ttRect = tt.getBoundingClientRect();
    const ttW = ttRect.width || 260;
    const ttH = ttRect.height || 100;
    const margin = 12;

    let top, placeBelow;
    if (rect.bottom + margin + ttH <= window.innerHeight) {
      top = rect.bottom + margin;
      placeBelow = true;
    } else if (rect.top - margin - ttH >= 0) {
      top = rect.top - margin - ttH;
      placeBelow = false;
    } else {
      top = Math.min(Math.max(rect.bottom + margin, 8), window.innerHeight - ttH - 8);
      placeBelow = true;
    }

    let left = rect.left + rect.width / 2 - ttW / 2;
    left = Math.min(Math.max(left, 8), window.innerWidth - ttW - 8);

    tt.style.top = top + "px";
    tt.style.left = left + "px";

    const targetCenterX = rect.left + rect.width / 2;
    let arrowLeft = targetCenterX - left - 8;
    arrowLeft = Math.min(Math.max(arrowLeft, 12), ttW - 28);
    arrow.style.left = arrowLeft + "px";
    arrow.className = "arrow " + (placeBelow ? "up" : "down");
  }

  // [확인 버튼 없이] 현재 단계 내용을 화면 문구에 반영합니다.
  function renderStep() {
    const step = STEPS[currentStepIndex];
    textEl.textContent = step.text;
    indicatorEl.textContent = `${currentStepIndex + 1} / ${STEPS.length}`;
    prevBtn.disabled = currentStepIndex === 0;
    nextBtn.textContent = currentStepIndex === STEPS.length - 1 ? "Done" : "Next";
  }

  function finishTutorial() {
    cancelAnimationFrame(rafId);
    host.remove();
  }

  nextBtn.addEventListener("click", () => {
    if (currentStepIndex < STEPS.length - 1) {
      currentStepIndex++;
      renderStep();
    } else {
      finishTutorial();
    }
  });

  prevBtn.addEventListener("click", () => {
    if (currentStepIndex > 0) {
      currentStepIndex--;
      renderStep();
    }
  });

  // 매 프레임마다 대상 버튼을 다시 찾아서 위치를 갱신합니다.
  // 스크롤/창 크기 변경/화면 재배치가 일어나도 항상 정확한 위치를 따라갑니다.
  function tick() {
    const step = STEPS[currentStepIndex];
    const target = step.find();
    if (target) {
      hl.style.display = "block";
      tt.style.display = "block";
      positionOverlay(target.getBoundingClientRect());
    } else {
      hl.style.display = "none";
      tt.style.display = "none";
    }
    rafId = requestAnimationFrame(tick);
  }

  renderStep();
  tick();
}

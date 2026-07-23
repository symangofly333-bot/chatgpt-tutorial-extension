// 이 확장 프로그램이 한 페이지에 두 번 실행되는 걸 막는 안전장치입니다.
if (!window.__cgptTutorialInjected) {
  window.__cgptTutorialInjected = true;

  // 요소가 실제로 화면(뷰포트) 안에 보이는지 확인합니다.
  function isVisibleInViewport(el) {
    const rect = el.getBoundingClientRect();
    const inViewport =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth;
    if (!inViewport) return false;
    // 좌표는 있지만 실제로는 안 보이는 요소(접힌 사이드바 안에 가려진 항목 등)를 걸러냅니다.
    // 요소의 중심점 위에 실제로 어떤 요소가 있는지 확인합니다.
    // 이때 우리 오버레이(말풍선)가 위를 덮고 있으면 검사를 방해하므로 잠시 무시합니다.
    tt.style.pointerEvents = "none";
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2
    );
    tt.style.pointerEvents = "auto";
    if (!hit) return false;
    if (el.contains(hit) || hit.contains(el)) return true;
    // 입력창 위의 투명 장식처럼, 가까운 친척 요소가 겹쳐있는 경우는 보이는 것으로 인정합니다.
    // (3단계 위 조상까지만 확인 — 멀리 떨어진 요소가 덮은 경우는 "가려짐"으로 판정)
    let parent = el.parentElement;
    for (let i = 0; i < 3 && parent; i++, parent = parent.parentElement) {
      if (parent.contains(hit)) return true;
    }
    return false;
  }

  // 후보 선택자 목록 중, 화면에 실제로 보이는 첫 번째 요소를 찾습니다.
  // (같은 선택자에 해당하는 요소가 여러 개일 때, 숨겨진 것은 건너뜁니다)
  function queryFirstVisible(selectors) {
    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (isVisibleInViewport(el)) return el;
      }
    }
    return null;
  }

  // 왼쪽 사이드바 "Recents" 아래의 첫 번째 대화 항목을 찾습니다.
  // 실제 대화 링크는 href가 "/c/..." 형태로 시작합니다 (New chat 같은 메뉴는 제외됨).
  function findFirstHistoryItem() {
    return queryFirstVisible(['a[data-sidebar-item="true"][href^="/c/"]']);
  }

  // "점 3개" 버튼이 나타날 위치(항목의 오른쪽 끝)를 가상 사각형으로 반환합니다.
  // 실제 버튼은 마우스를 올려야만 보이는 숨김 요소라, 직접 찾으면 크기가 0이라
  // 위치 계산이 불가능합니다. 그래서 항목 자체의 오른쪽 끝 좌표를 대신 씁니다.
  function findHistoryItemOptionsButton() {
    const item = findFirstHistoryItem();
    if (!item) return null;
    const rect = item.getBoundingClientRect();
    // 높이가 지나치게 작은(4px 이하) 항목은 비정상이므로 대상으로 쓰지 않습니다.
    if (rect.width === 0 || rect.height <= 4) return null;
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

  // 점 3개 버튼 위치와 가장 가까운 팝업 메뉴를 찾습니다.
  // (계정 메뉴 등 다른 [role="menu"]가 열려 있어도 엉뚱한 메뉴를 가리키지 않도록)
  function findHistoryOptionsMenu() {
    const anchor = findHistoryItemOptionsButton();
    if (!anchor) return null;

    const anchorRect = anchor.getBoundingClientRect();
    const anchorX = anchorRect.left + anchorRect.width / 2;
    const anchorY = anchorRect.top + anchorRect.height / 2;

    let closestMenu = null;
    let closestGap = Infinity;

    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (!isVisibleInViewport(menu)) continue;

      // 메뉴 상자와 점 3개 버튼 사이의 실제 간격을 계산합니다.
      // 충분히 가까운(48px 이내) 메뉴만 인정 — 멀리 있는 다른 메뉴(계정 메뉴 등)를 배제합니다.
      const rect = menu.getBoundingClientRect();
      const dx = Math.max(rect.left - anchorX, 0, anchorX - rect.right);
      const dy = Math.max(rect.top - anchorY, 0, anchorY - rect.bottom);
      const gap = Math.hypot(dx, dy);

      if (gap <= 48 && gap < closestGap) {
        closestGap = gap;
        closestMenu = menu;
      }
    }

    return closestMenu;
  }

  // 프롬프트 입력창 옆의 + 버튼을 찾습니다.
  function findComposerPlusButton() {
    return queryFirstVisible([
      '[data-testid="composer-plus-btn"]',
      'button[aria-label*="Add" i]',
      'form button[aria-haspopup]'
    ]);
  }

  // 순서대로 안내할 단계입니다.
  // find: 그 단계에서 가리킬 요소를 찾는 함수 (못 찾으면 null 반환 → 화살표 숨김)
  // text: 화살표 옆에 보여줄 설명 문구
  const STEPS = [
    {
      // 1번: 입력창과 전송을 한 단계로 안내합니다.
      // (전송 버튼은 글을 입력해야 나타나므로, 단계를 나누면 입력 없이 Next를 눌렀을 때 막힙니다)
      find: () => queryFirstVisible(['#prompt-textarea', 'div[contenteditable="true"]']),
      text: "Type what you want help with in your own words. When you're ready, select the arrow to send it."
    },
    {
      find: findFirstHistoryItem,
      text: "Your previous chats appear here. Select one to continue where you left off."
    },
    {
      find: findHistoryItemOptionsButton,
      text: "Hover over a chat and select the three dots to rename, archive, or manage it.",
      // 점 3개를 눌러 메뉴가 실제로 열리면(우리 오버레이가 메뉴를 감지하면) 자동으로 다음 단계로 넘어갑니다.
      advanceWhen: () => !!findHistoryOptionsMenu()
    },
    {
      find: findHistoryOptionsMenu,
      text: "From here, you can pin a chat or rename its title.",
      // 메뉴가 아직 안 열려 있으면 중앙에 뜨지 않고, 숨은 채로 메뉴가 열리기를 기다립니다.
      waitWhenMissing: true,
      // 직전 단계는 "메뉴가 열리면 자동 진행" 조건이 이미 충족된 상태라 Back을 잠급니다.
      noBack: true,
      // 메뉴가 열려 있다가 닫히면(아무 곳이나 클릭 등) 자동으로 다음 단계로 넘어갑니다.
      // ChatGPT 메뉴가 열려 있는 동안은 바깥 클릭을 메뉴 닫기에 먼저 써버려서,
      // Next 버튼 첫 클릭이 전달되지 않는 문제를 이렇게 해결합니다.
      advanceWhen: () => {
        const open = !!findHistoryOptionsMenu();
        if (open) menuWasOpenInStep = true;
        return menuWasOpenInStep && !open;
      }
    },
    {
      find: () => queryFirstVisible(['a[href^="/images"]']),
      text: "Here you can create and edit images with AI. Try generating one in a style you like."
    },
    {
      find: () => queryFirstVisible(['a[href^="/library"]']),
      text: "This is your Library. Files you upload or create are saved here, so you can find and reuse them later."
    },
    {
      find: () => queryFirstVisible(['a[href^="/projects"]', '[data-testid="sidebar-item-projects"]']),
      text: "Create a project to keep chats, files, and instructions for one goal together."
    },
    {
      find: () => queryFirstVisible(['a[href^="/plugins"]', 'a[href^="/apps"]', '[data-testid="sidebar-item-plugins"]']),
      text: "Optional: Plugins add extra tools to ChatGPT. Review what a plugin can access before connecting it."
    },
    {
      find: () => queryFirstVisible(['a[href^="/codex"]', '[data-testid="sidebar-item-codex"]']),
      text: "Optional: Codex is for coding work such as writing and fixing code. You can skip it if you don't code."
    },
    {
      // New chat으로 돌아가기. 이미 채팅 화면이라 + 버튼이 보이면 자동으로 다음 단계로 넘어갑니다.
      find: () => queryFirstVisible(['a[data-sidebar-item="true"][href="/"]', 'a[href="/"]']),
      text: "Almost done! Click New chat to return to the start screen.",
      advanceWhen: () => !!findComposerPlusButton()
    },
    {
      find: findComposerPlusButton,
      text: "Use + to attach a photo or file and open the tools available to you. Try clicking it.",
      // + 버튼이 나타날 때까지 숨어서 기다립니다.
      waitWhenMissing: true,
      // 사용자가 + 버튼을 실제로 클릭하는 순간 다음 단계로 넘어갑니다.
      advanceOnClick: true,
      // 직전 단계는 "+ 버튼이 보이면 자동 진행" 조건이 이미 충족된 상태라 Back을 잠급니다.
      noBack: true
    },
    {
      // 왼쪽 아래 계정(Upgrade) 영역
      find: () => queryFirstVisible([
        '[data-testid="accounts-profile-button"]',
        'button[aria-label*="profile" i]',
        'button[aria-label*="account" i]'
      ]),
      text: "Click your account area at the bottom left. The menu has Settings, Help, plan details, and sign-out.",
      // 직전 단계에서 열려있던 팝업이 먼저 닫힌 뒤, 새로 메뉴가 열리면 다음으로 넘어갑니다.
      advanceWhen: () => {
        const open = !!queryFirstVisible(['[role="menu"]']);
        if (!open) menuWasClosedInStep = true;
        return menuWasClosedInStep && open;
      }
    },
    {
      // 계정 메뉴에서 Settings 클릭 안내
      find: () => queryFirstVisible(['[role="menu"]']),
      text: "Select \"Settings\" to manage how ChatGPT looks, behaves, and protects your account.",
      waitWhenMissing: true,
      // 설정 창(dialog)이 열리면 자동으로 다음 단계로 넘어갑니다.
      advanceWhen: () => !!queryFirstVisible(['[role="dialog"]'])
    },
    {
      // Personalization 설명
      find: () => queryFirstVisible([
        '[role="dialog"] [data-testid*="personalization" i]',
        '[role="dialog"] button[aria-label*="Personalization" i]'
      ]),
      text: "Use Personalization to adjust how ChatGPT responds and what it remembers about you.",
      // 설정 창이 아직 안 열려 있으면 중앙에 뜨지 않고, 열릴 때까지 숨어서 기다립니다.
      waitWhenMissing: true,
      // 직전 단계는 "설정 창이 열리면 자동 진행" 조건이 이미 충족된 상태라,
      // Back으로 돌아가도 즉시 다시 이 단계로 튕겨 돌아옵니다. 그래서 Back을 잠급니다.
      noBack: true
    },
    {
      // Data controls 설명
      find: () => queryFirstVisible([
        '[role="dialog"] [data-testid*="data-control" i]',
        '[role="dialog"] button[aria-label*="Data controls" i]'
      ]),
      text: "Use Data controls to choose how your conversations are used, export your data, or delete your account.",
      waitWhenMissing: true
    }
  ];

  let currentStepIndex = 0;
  let timerId = null;
  // 현재 단계에서 메뉴가 한 번이라도 열렸는지/닫혔는지 기억합니다. (단계가 바뀌면 초기화)
  let menuWasOpenInStep = false;
  let menuWasClosedInStep = false;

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
        box-sizing: border-box;
        width: min(260px, calc(100vw - 16px));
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
      .close {
        position: absolute;
        top: 6px;
        right: 8px;
        background: none;
        border: none;
        color: #888;
        font-size: 16px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 6px;
      }
      .close:hover { color: #fff; }
    </style>
    <div class="hl" id="hl"></div>
    <div class="tt" id="tt">
      <div class="arrow" id="arrow"></div>
      <button class="close" id="close" title="Skip tour">&times;</button>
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
  const closeBtn = shadow.getElementById("close");

  // 대상을 못 찾았을 때, 설명창을 화면 중앙에 띄웁니다. (화살표/테두리는 숨김)
  // 대상이 없어도 Next/Back 버튼이 사라지지 않아 진행이 막히지 않습니다.
  function positionFallback() {
    tt.style.top = "50%";
    tt.style.left = "50%";
    tt.style.transform = "translate(-50%, -50%)";
    arrow.style.display = "none";
  }

  // 대상 버튼의 화면 좌표를 기준으로 화살표 + 설명 박스 위치를 다시 계산합니다.
  function positionOverlay(rect) {
    tt.style.transform = "";
    arrow.style.display = "block";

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

    const maxLeft = Math.max(8, window.innerWidth - ttW - 8);
    let left = rect.left + rect.width / 2 - ttW / 2;
    left = Math.min(Math.max(left, 8), maxLeft);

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
    menuWasOpenInStep = false;
    menuWasClosedInStep = false;
    const step = STEPS[currentStepIndex];
    textEl.textContent = step.text;
    indicatorEl.textContent = `${currentStepIndex + 1} / ${STEPS.length}`;
    prevBtn.disabled = currentStepIndex === 0 || !!step.noBack;
    nextBtn.textContent = currentStepIndex === STEPS.length - 1 ? "Done" : "Next";
  }

  let finished = false;
  // 마지막 단계를 마치고 "완료 화면"을 보여주는 중인지 여부입니다.
  let completed = false;

  function finishTutorial() {
    finished = true;
    clearTimeout(timerId);
    host.remove();
  }

  // 갑자기 사라지는 대신, 짧은 완료 화면을 중앙에 보여줍니다.
  function showCompletion() {
    completed = true;
    clearTimeout(timerId);
    hl.style.display = "none";
    tt.style.display = "block";
    indicatorEl.textContent = "";
    textEl.textContent = "That's the end of the tour. You're ready to use ChatGPT — enjoy!";
    prevBtn.style.display = "none";
    nextBtn.textContent = "Finish";
    positionFallback();
  }

  nextBtn.addEventListener("click", () => {
    if (completed) {
      finishTutorial();
      return;
    }
    if (currentStepIndex < STEPS.length - 1) {
      currentStepIndex++;
      renderStep();
      updateOverlay(); // 다음 tick(최대 0.1초)을 기다리지 않고 즉시 새 위치로 이동
    } else {
      showCompletion();
    }
  });

  // × 버튼: 언제든 가이드를 건너뛰고 종료합니다.
  closeBtn.addEventListener("click", finishTutorial);

  prevBtn.addEventListener("click", () => {
    if (currentStepIndex > 0) {
      currentStepIndex--;
      renderStep();
      updateOverlay();
    }
  });

  // 우리 말풍선을 클릭했을 때 그 클릭이 ChatGPT 페이지에도 전달되면,
  // 열려있는 메뉴/설정 창이 "바깥 클릭"으로 오해하고 닫혀버립니다. 그래서 전달을 차단합니다.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "touchstart"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }

  // 사용자가 대상(예: + 버튼)을 실제로 클릭하는 순간을 감지해 다음 단계로 넘어갑니다.
  // (클릭으로 열리는 팝업의 모양이 제각각이라, 팝업 감지 대신 클릭 자체를 감지합니다)
  document.addEventListener("pointerdown", (e) => {
    if (finished) return;
    const step = STEPS[currentStepIndex];
    if (!step.advanceOnClick) return;
    const target = step.find();
    if (!target) return;
    const r = target.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      if (currentStepIndex < STEPS.length - 1) {
        currentStepIndex++;
        renderStep();
      } else {
        showCompletion();
      }
    }
  }, true);

  // 현재 단계의 대상을 찾아 오버레이 위치를 갱신합니다. (자동 진행 조건도 여기서 확인)
  function updateOverlay() {
    if (completed) return;
    let step = STEPS[currentStepIndex];
    // 이 단계에 자동 진행 조건이 있고 그 조건이 충족되면(예: 메뉴가 열림), 다음 단계로 넘어갑니다.
    // 마지막 단계라면 튜토리얼을 종료합니다.
    if (step.advanceWhen && step.advanceWhen()) {
      if (currentStepIndex < STEPS.length - 1) {
        currentStepIndex++;
        renderStep();
        step = STEPS[currentStepIndex];
      } else {
        showCompletion();
        return;
      }
    }
    const target = step.find();
    if (target) {
      tt.style.display = "block";
      hl.style.display = "block";
      positionOverlay(target.getBoundingClientRect());
    } else if (step.waitWhenMissing) {
      // 대상이 나타날 때까지 설명창을 숨기고 기다립니다. (예: 5단계 — 메뉴가 열릴 때까지)
      tt.style.display = "none";
      hl.style.display = "none";
    } else {
      // 설명창(문구 + Next/Back 버튼)은 유지하고 중앙에 띄웁니다.
      tt.style.display = "block";
      hl.style.display = "none";
      positionFallback();
    }
  }

  // 0.1초마다 오버레이를 갱신합니다. 튜토리얼이 끝나면 반복을 멈춥니다.
  function tick() {
    if (finished || completed) return;
    updateOverlay();
    timerId = setTimeout(tick, 100);
  }

  renderStep();
  tick();
}

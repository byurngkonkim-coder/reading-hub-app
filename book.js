'use strict';
/* 폰 앱 책 학습 화면의 폰 쪽 코드(원본). 책 화면 자체는 template/book_view.js(PC 허브와 공용)이고,
   build_hub 가 @@BOOK_VIEW@@ 표시 줄에 그 파일을 넣어 template/app/book.js 를 만든다 — app/book.js 는 직접 고치지 않는다.
   폰 쪽 차이: 「주제 허브」 대신 「책 목록」, 도서 전환은 주소(#번호), 원문 보기는 #책/장/위치 화면, 학습 기록은 이 폰에 저장하고
   저장할 때마다 index.html 에 알려 드라이브 백업을 맡긴다(메모 아래 문구도 백업 상태를 보여 줌). */
const Hub = (() => {
  const STORAGE_KEY = 'book_hub_v2_state';
  const TOC_BESIDE = window.matchMedia('(min-width: 1000px) and (min-height: 501px)');
  const IS_PHONE = window.matchMedia('(max-width: 759px), (max-height: 500px)').matches;
  const defaultState = {
    bookId: '', bookTab: 'overview', chapterByBook: {}, readChapters: {}, quizAnswers: {}, quizFilter: 'all',
    recallState: {}, selectedIdeaId: null,
    selectedConcept: null, quoteTag: 'ALL', quoteMode: 'list', flashIndex: 0, flashRevealed: false, notes: {}
  };
  const uiSearch = { glossaryFilter: 'all', glossaryQ: '' };
  let allBooks = [], book = null, bookIdx = 0;

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return Object.assign({}, defaultState, saved, {
        chapterByBook: Object.assign({}, saved.chapterByBook || {})
      });
    } catch (e) {
      return Object.assign({}, defaultState);
    }
  }
  const state = loadState();
  let changed = () => {}, backupLabel = () => '';   // 기록 백업은 index.html 이 맡는다
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { showToast('⚠️ 기록을 저장하지 못했습니다. 저장 공간을 확인해 주세요.'); }
    changed();
  }
  const getBook = () => book;
  const isBookLoaded = () => true;
  const render = () => { document.getElementById('view').innerHTML = renderBookView(book); revealActive(); curtain(); };
  const onBookScreen = () => Boolean(book && document.querySelector('#view .book-head'));

  /* 이 장의 원문으로 가는 버튼. 위치를 추정했거나 못 찾은 장은 그렇게 알린다 */
  function sourceButtonHtml(b, chIdx) {
    if (!b.sourceAt) return '';
    const s = b.sourceAt[chIdx];
    const hint = !s ? '위치를 찾지 못해 처음부터 엽니다' : s.est ? '추정 위치' : '';
    return `<button class="btn" data-go="${bookIdx}/${chIdx}/${s ? s.at : 0}">📜 원문 보기</button>`
      + (hint ? `<span class="badge badge-warn">${hint}</span>` : '');
  }


  /* 책 학습 화면 — PC 허브(template/hub_template.html)와 폰 앱(template/app_book.js)이 같이 쓴다(12-22 D-019).
     build_hub 가 두 파일의 @@BOOK_VIEW@@ 표시 줄에 이 파일을 그대로 넣는다. 책 화면은 여기서만 고친다.
     쪽마다 다른 곳은 각 파일이 정의한다: chapterOverrideHtml(book) · sourceButtonHtml(book, chIdx) · noteStatusHtml()
     · bookLoadingHtml(book) · backButtonHtml() · switchBooks() · switchValue(b, i) */

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function bookMetrics(book) {
    if (!book) return { totalCh: 0, readCh: 0, totalQ: 0, answeredQ: 0, correctQ: 0, totalM: 0 };
    if (Array.isArray(book.chapters)) {
      const chs = book.chapters.filter(c => !isAppendix(c.id));   // 용어 묶음은 장으로 세지 않는다
      const totalCh = chs.length;
      const readCh = chs.filter(c => state.readChapters[c.id]).length;
      const totalQ = (book.quizzes || []).length;
      const answeredQ = (book.quizzes || []).filter(q => state.quizAnswers[q.id] !== undefined).length;
      const correctQ = (book.quizzes || []).filter(q => state.quizAnswers[q.id] === q.answer).length;
      const totalM = (book.memoryQuotes || []).length;
      return { totalCh, readCh, totalQ, answeredQ, correctQ, totalM };
    }
    const chIds = (book.chapterIds || []).filter(id => !isAppendix(id));
    const qIdx = book.quizIndex || [];
    const mIds = book.quoteIds || [];
    const totalCh = chIds.length;
    const readCh = chIds.filter(cid => state.readChapters[cid]).length;
    const totalQ = qIdx.length;
    const answeredQ = qIdx.filter(pair => state.quizAnswers[pair[0]] !== undefined).length;
    const correctQ = qIdx.filter(pair => state.quizAnswers[pair[0]] === pair[1]).length;
    const totalM = mIds.length;
    return { totalCh, readCh, totalQ, answeredQ, correctQ, totalM };
  }
  function gradeBadgeClass(level) {
    if (level === 'verified') return 'badge-success';
    if (level === 'local') return 'badge-primary';
    return 'badge-warn';
  }
  function renderGlossaryCardsHtml(filtered) {
    return filtered.length ? filtered.map(g => {
      const isEn = g.category === 'english';
      const badgeCls = isEn ? 'badge-primary' : 'badge-accent';
      const badgeTxt = isEn ? '🔤 주요 영문·외래어' : '📘 핵심 개념';
      return `
        <div class="card" style="padding:16px 18px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <span class="badge ${badgeCls}">${badgeTxt}</span>
            <span class="badge badge-neutral">${esc(g.chapterLabel || '본문')}</span>
          </div>
          <h3 style="margin:0 0 6px;font-size:var(--fs-md);">
            ${esc(g.term)}
            ${g.koLabel && g.koLabel !== '핵심 개념' ? `<span style="font-size:var(--fs-sm);font-weight:600;color:var(--text-muted);margin-left:6px;">(${esc(g.koLabel)})</span>` : ''}
          </h3>
          <p style="margin:0 0 8px;font-size:var(--fs-sm);line-height:1.65;">${esc(g.definition)}</p>
          ${g.example ? `<div style="padding:8px 12px;background:var(--bg);border-radius:6px;font-size:var(--fs-xs);color:var(--text-muted);"><strong>책 속 용례:</strong> ${esc(g.example)}</div>` : ''}
        </div>
      `;
    }).join('') : `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--text-soft);">조건에 맞는 용어가 없습니다.</div>`;
  }
  function updateGlossaryListPartial() {
    const book = getBook(state.bookId);
    if (!book || !isBookLoaded(book.id)) return;
    const allItems = getBookGlossaryList(book);
    const q = (uiSearch.glossaryQ || '').trim().toLowerCase();
    const filtered = allItems.filter(g => {
      if (uiSearch.glossaryFilter === 'english' && g.category !== 'english') return false;
      if (uiSearch.glossaryFilter === 'concept' && g.category === 'english') return false;
      if (q) {
        const hay = `${g.term || ''} ${g.koLabel || ''} ${g.definition || ''} ${g.example || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const gridEl = document.getElementById('glossary-grid');
    if (gridEl) gridEl.innerHTML = renderGlossaryCardsHtml(filtered);
  }
  function renderBookOverview(book) {
    const ideas = book.coreIdeas || [];
    const selIdea = state.selectedIdeaId && ideas.some(i => i.id === state.selectedIdeaId)
      ? state.selectedIdeaId : (ideas[0] ? ideas[0].id : null);
    const connectedIds = new Set(selIdea ? [selIdea] : []);
    (book.ideaLinks || []).forEach(l => {
      if (l.from === selIdea) connectedIds.add(l.to);
      if (l.to === selIdea) connectedIds.add(l.from);
    });
    const ideaMap = Object.fromEntries(ideas.map(i => [i.id, i.name]));
    const activeIdeaObj = ideas.find(i => i.id === selIdea);

    const bs = book.bookSummary || null;
    const bookSummaryHtml = bs && (bs.bookIntro || bs.publisherReview) ? `
      <div class="card" style="margin-bottom:18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:var(--fs-md);">📖 책 전체 요약 (책소개 · 출판사 서평)</strong>
            <span class="badge ${bs.sourceType === 'web' ? 'badge-success' : 'badge-neutral'}">${bs.sourceType === 'web' ? '🌐 ' : '📄 '}${esc(bs.sourceName || '전체 요약')}</span>
          </div>
          ${bs.sourceUrl ? `<a href="${esc(bs.sourceUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:var(--fs-xs);color:var(--primary);font-weight:700;display:inline-flex;align-items:center;min-height:var(--tap);">원문 책소개 보기 ↗</a>` : ''}
        </div>
        <div class="pair">
          ${bs.bookIntro ? `
            <div>
              <div class="pair-label" style="color:var(--primary);">책소개</div>
              <div class="prose">${esc(bs.bookIntro)}</div>
            </div>
          ` : ''}
          ${bs.publisherReview ? `
            <details class="review" ${IS_PHONE ? '' : 'open'}>
              <summary class="pair-label" style="color:var(--accent);">출판사 서평 · 핵심 해설</summary>
              <div class="prose">${esc(bs.publisherReview)}</div>
            </details>
          ` : ''}
        </div>
      </div>
    ` : '';

    return `
      <div class="card" style="margin-bottom:18px;">
        <div class="pair">
          <div>
            <div class="pair-label" style="color:var(--primary);">한 문장 핵심 요약</div>
            <p style="font-size:var(--fs-md);font-weight:700;margin:0;max-width:42em;">${esc(book.oneLineSummary)}</p>
          </div>
          <div>
            <div class="pair-label" style="color:var(--accent);">더 깊은 뜻</div>
            <div class="prose">${esc(book.deeperMeaning)}</div>
          </div>
        </div>
      </div>

      ${bookSummaryHtml}

      <h3 class="section-title">🗺️ 전체 흐름 3단계 (3막 구조)</h3>
      <div class="grid-3" style="margin-bottom:22px;">
        ${(book.threeStages || []).map(st => `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span class="badge badge-primary">STEP ${st.step}</span>
              <span style="font-size:var(--fs-xs);color:var(--text-soft);font-weight:700;">${esc(st.range)}</span>
            </div>
            <h4 style="margin:0 0 6px;font-size:var(--fs-md);">${esc(st.title)}</h4>
            <p style="margin:0;font-size:var(--fs-sm);color:var(--text-muted);">${esc(st.summary)}</p>
          </div>
        `).join('')}
      </div>

      <h3 class="section-title">🎨 시각 노트 (기억 단서 & 근거 인용)</h3>
      <div class="grid-3" style="margin-bottom:22px;">
        ${(book.visualNotes || []).map(v => `
          <div class="card" style="padding:16px;">
            <div style="font-size:24px;margin-bottom:4px;">${v.icon}</div>
            <h4 style="margin:0 0 5px;font-size:var(--fs-md);">${esc(v.title)}</h4>
            <p style="margin:0 0 10px;font-size:var(--fs-sm);color:var(--text-muted);">${esc(v.desc)}</p>
            <div style="font-size:var(--fs-xs);padding:8px 10px;background:var(--bg);border-radius:6px;color:var(--text-muted);">
              ${esc(v.quote)}
            </div>
          </div>
        `).join('')}
      </div>

      ${ideas.length ? `
        <div class="card" style="margin-bottom:22px;">
          <h3 class="section-title">🔗 핵심 아이디어 & 인과 연결도 (클릭해서 연결 확인)</h3>
          <p class="section-sub">개념 카드를 클릭하면 원문 근거와 연결된 인과 고리(A → B)가 강조됩니다.</p>
          <div class="idea-nodes">
            ${ideas.map(idea => {
              const cls = idea.id === selIdea ? 'selected' : (connectedIds.has(idea.id) ? 'linked' : '');
              return `
                <button class="idea-node ${cls}" data-select-idea="${idea.id}">
                  <div style="font-weight:800;font-size:var(--fs-sm);margin-bottom:4px;">${esc(idea.name)}</div>
                  <div style="font-size:var(--fs-xs);color:var(--text-muted);">${esc(idea.desc)}</div>
                </button>
              `;
            }).join('')}
          </div>
          ${activeIdeaObj ? `
            <div style="padding:12px 14px;background:var(--primary-soft);border-radius:8px;margin-bottom:14px;font-size:var(--fs-sm);">
              <strong>선택 개념 근거 (${esc(activeIdeaObj.name)}):</strong> ${esc(activeIdeaObj.quote)}
            </div>
          ` : ''}
          <div>
            ${(book.ideaLinks || []).map(l => {
              const isActive = l.from === selIdea || l.to === selIdea;
              return `
                <div class="link-row ${isActive ? 'active-link' : ''}">
                  <strong>${esc(ideaMap[l.from] || l.from)}</strong> → <strong>${esc(ideaMap[l.to] || l.to)}</strong>
                  <span style="color:var(--text-muted);"> : ${esc(l.reason)}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}

      <div class="card">
        <h3 class="section-title">🏷️ 책 전체를 가로지르는 핵심 테마</h3>
        <div class="table-wrap">
          <table class="compare-table">
            <thead><tr><th style="width:20%;">테마</th><th style="width:32%;">한 줄 설명</th><th style="width:14%;">나오는 장</th><th>근거 인용</th></tr></thead>
            <tbody>
              ${(book.themes || []).map(t => `
                <tr>
                  <td class="axis-col">${esc(t.name)}</td>
                  <td data-label="한 줄 설명">${esc(t.desc)}</td>
                  <td data-label="나오는 장"><span class="badge badge-neutral">${esc(t.chapters)}</span></td>
                  <td data-label="근거 인용" style="color:var(--text-muted);">${esc(t.quote)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }
  function renderQuizCard(q, idx, book) {
    const picked = state.quizAnswers[q.id];
    const isAnswered = picked !== undefined;
    const isCorrect = picked === q.answer;
    return `
      <div class="quiz-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div style="display:flex;gap:6px;align-items:center;">
            <span class="badge badge-primary">Q${idx + 1}</span>
            <span class="badge badge-accent">${esc(q.type)}</span>
          </div>
          ${isAnswered ? (isCorrect ? '<span class="badge badge-success">정답 ✓</span>' : '<span class="badge badge-danger">오답 ✕</span>') : '<span class="badge badge-neutral">미풀이</span>'}
        </div>
        <p style="font-weight:700;font-size:var(--fs-md);margin:0 0 12px;">${esc(q.question)}</p>
        <div>
          ${optionOrder(q).map((oi, pos) => {
            let cls = '';
            if (isAnswered) {
              if (oi === q.answer) cls = 'correct';
              else if (oi === picked) cls = 'wrong';
            }
            return `
              <button class="quiz-opt ${cls}" data-quiz-id="${q.id}" data-opt-idx="${oi}">
                <span style="font-weight:800;min-width:20px;">${pos + 1}.</span>
                <span>${esc(q.options[oi])}</span>
              </button>
            `;
          }).join('')}
        </div>
        ${isAnswered ? `
          <div class="quiz-exp">
            <strong>${isCorrect ? '✅ 정답 해설:' : '❌ 오답 해설:'}</strong> ${esc(q.explanation)}
            ${book && q.chapterId ? `
              <div style="margin-top:8px;">
                <button class="btn btn-sm" data-jump-chapter="${q.chapterId}">📑 해당 장 복습하러 가기 →</button>
              </div>
            ` : ''}
          </div>
        ` : ''}
      </div>
    `;
  }
  function renderBookQuiz(book) {
    const m = bookMetrics(book);
    const wrongList = book.quizzes.filter(q => state.quizAnswers[q.id] !== undefined && state.quizAnswers[q.id] !== q.answer);
    const unansList = book.quizzes.filter(q => state.quizAnswers[q.id] === undefined);
    const list = state.quizFilter === 'wrong' ? wrongList : state.quizFilter === 'unanswered' ? unansList : book.quizzes;

    return `
      <div class="card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div>
            <h3 style="margin:0 0 4px;">📝 능동 인출 퀴즈 & 오답노트</h3>
            <div style="font-size:var(--fs-sm);color:var(--text-muted);">
              정답 <strong>${m.correctQ}</strong> / 풀이 <strong>${m.answeredQ}</strong> / 전체 <strong>${m.totalQ}</strong> (오답 <strong>${wrongList.length}</strong>문항)
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-sm ${state.quizFilter === 'all' ? 'btn-primary' : ''}" data-quiz-filter="all">전체 (${m.totalQ})</button>
            <button class="btn btn-sm ${state.quizFilter === 'unanswered' ? 'btn-primary' : ''}" data-quiz-filter="unanswered">미풀이 (${unansList.length})</button>
            <button class="btn btn-sm ${state.quizFilter === 'wrong' ? 'btn-primary' : ''}" data-quiz-filter="wrong">오답노트 (${wrongList.length})</button>
            ${wrongList.length > 0 ? `<button class="btn btn-sm" data-retry-wrong="${book.id}">↺ 오답만 다시 풀기</button>` : ''}
            <button class="btn btn-sm" data-reset-quiz="${book.id}">전체 재도전</button>
          </div>
        </div>
      </div>
      ${list.length === 0
        ? `<div class="card" style="text-align:center;color:var(--text-muted);padding:36px;">해당 조건의 문제가 없습니다. 🎉</div>`
        : `<div class="stack">${list.map((q, i) => renderQuizCard(q, i, book)).join('')}</div>`}
    `;
  }
  function renderBookQuotes(book) {
    const quotes = book.memoryQuotes || [];
    const allTags = ['ALL', ...Array.from(new Set(quotes.flatMap(m => m.tags || [])))];
    const filtered = state.quoteTag === 'ALL' ? quotes : quotes.filter(m => (m.tags || []).includes(state.quoteTag));

    let body = '';
    if (state.quoteMode === 'flashcard') {
      const idx = filtered.length ? (state.flashIndex % filtered.length) : 0;
      const item = filtered[idx];
      body = item ? `
        <div class="flashcard">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
            <span class="badge badge-accent">플래시카드 ${idx + 1} / ${filtered.length}</span>
            <span class="badge badge-neutral">${esc(item.chapterLabel)}</span>
          </div>
          <div class="cue-grid">
            <div class="cue-box"><div class="cue-label">키워드 단서</div>${(item.cues.keywords || []).map(k => `<span class="badge badge-primary" style="margin:0 4px 4px 0;">${esc(k)}</span>`).join('')}</div>
            <div class="cue-box"><div class="cue-label">상황 단서</div>${esc(item.cues.situation)}</div>
            <div class="cue-box"><div class="cue-label">통념 대조</div>${esc(item.cues.contrast)}</div>
          </div>
          ${!state.flashRevealed ? `
            <div style="text-align:center;padding:24px 0 8px;">
              <button class="btn btn-primary" id="btn-flash-reveal">👁️ 정답 문장·메시지 뒤집기</button>
            </div>
          ` : `
            <div class="recall-answer">
              <p class="quote-text">${esc(item.quote)}</p>
              <div style="color:var(--primary);font-weight:700;font-size:var(--fs-sm);">💡 ${esc(item.message)}</div>
            </div>
          `}
          <div class="ch-nav">
            <button class="btn" data-flash-nav="-1">◀ 이전 카드</button>
            <button class="btn btn-primary" data-flash-nav="1">다음 카드 ▶</button>
          </div>
        </div>
      ` : '<div class="card">표시할 문장이 없습니다.</div>';
    } else {
      body = `<div class="stack">${filtered.map(item => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <span class="badge badge-neutral">${esc(item.chapterLabel)}</span>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              ${(item.tags || []).map(t => `<span class="badge badge-primary">${esc(t)}</span>`).join('')}
            </div>
          </div>
          <p class="quote-text">${esc(item.quote)}</p>
          <p style="margin:0 0 12px;color:var(--primary);font-weight:700;font-size:var(--fs-sm);">💡 1줄 메시지: ${esc(item.message)}</p>
          <div class="cue-grid" style="margin-bottom:10px;">
            <div class="cue-box"><div class="cue-label">키워드 단서</div>${(item.cues.keywords || []).join(' · ')}</div>
            <div class="cue-box"><div class="cue-label">상황 단서</div>${esc(item.cues.situation)}</div>
            <div class="cue-box"><div class="cue-label">통념 대조</div>${esc(item.cues.contrast)}</div>
          </div>
          <button class="btn btn-sm no-print" data-jump-chapter="${item.chapterId}">📑 해당 장 원문 맥락 보기 →</button>
        </div>
      `).join('')}</div>`;
    }

    return `
      <div class="card no-print" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <h3 style="margin:0 0 2px;">💡 기억 문장 보관함 (${quotes.length}선)</h3>
            <div style="font-size:var(--fs-sm);color:var(--text-muted);">상황 태그별로 모아보거나 플래시카드로 인출 연습하고, 1페이지 치트시트로 복사·인쇄합니다.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-sm ${state.quoteMode === 'list' ? 'btn-primary' : ''}" data-quote-mode="list">📋 리스트</button>
            <button class="btn btn-sm ${state.quoteMode === 'flashcard' ? 'btn-primary' : ''}" data-quote-mode="flashcard">🃏 플래시카드</button>
            <button class="btn btn-sm" id="btn-copy-cheatsheet">📄 1p 마크다운 복사</button>
            <button class="btn btn-sm" id="btn-print-cheatsheet">🖨️ 인쇄</button>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${allTags.map(t => `<button class="btn btn-sm ${state.quoteTag === t ? 'btn-accent' : ''}" data-quote-tag="${esc(t)}">${t === 'ALL' ? '전체 태그' : esc(t)}</button>`).join('')}
        </div>
      </div>
      ${body}
    `;
  }
  function getBookGlossaryList(book) {
    if (Array.isArray(book.glossary) && book.glossary.length) return book.glossary;
    return (book.coreIdeas || []).map(ci => ({
      term: ci.name,
      koLabel: '핵심 개념',
      category: 'concept',
      definition: ci.desc || '',
      example: ci.quote || '',
      chapterLabel: '핵심 아이디어',
    }));
  }
  function renderBookGlossary(book) {
    const allItems = getBookGlossaryList(book);
    const enCnt = allItems.filter(g => g.category === 'english').length;
    const koCnt = allItems.filter(g => g.category !== 'english').length;
    const q = (uiSearch.glossaryQ || '').trim().toLowerCase();

    const filtered = allItems.filter(g => {
      if (uiSearch.glossaryFilter === 'english' && g.category !== 'english') return false;
      if (uiSearch.glossaryFilter === 'concept' && g.category === 'english') return false;
      if (q) {
        const hay = `${g.term || ''} ${g.koLabel || ''} ${g.definition || ''} ${g.example || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cardsHtml = renderGlossaryCardsHtml(filtered);

    return `
      <div class="card" style="margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
          <div>
            <h2 style="margin:0 0 4px;font-size:var(--fs-lg);">📖 주요 영문 및 핵심 용어 개념 사전</h2>
            <p style="margin:0;font-size:var(--fs-sm);color:var(--text-muted);">OCR 맞춤법 교정 본문에서 추출한 주요 영문·외래어 용어(${enCnt}개)와 책 핵심 개념 정의(${koCnt}개)입니다.</p>
          </div>
          <input id="glossary-search" class="field field-search" type="search" value="${esc(uiSearch.glossaryQ)}" aria-label="용어·뜻 검색" placeholder="🔍 용어·뜻 검색..." />
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${uiSearch.glossaryFilter === 'all' ? 'btn-primary' : ''}" data-glossary-filter="all">전체 (${allItems.length})</button>
          <button class="btn btn-sm ${uiSearch.glossaryFilter === 'english' ? 'btn-primary' : ''}" data-glossary-filter="english">🔤 주요 영문·외래어 (${enCnt})</button>
          <button class="btn btn-sm ${uiSearch.glossaryFilter === 'concept' ? 'btn-primary' : ''}" data-glossary-filter="concept">📘 핵심 개념 정의 (${koCnt})</button>
        </div>
      </div>
      <div class="grid-2" id="glossary-grid">${cardsHtml}</div>
    `;
  }
  function revealActive() {
    document.querySelectorAll('.scroll-x, .toc-panel').forEach(box => {
      const el = box.querySelector('.active');
      if (!el) return;
      const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
      box.scrollLeft += r.left - b.left - (b.width - r.width) / 2;
      box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    });
    landFlow();
  }

  /* 분석 읽기에서 읽던 자리(D-030) — 장 단위로 chapterByBook 에 기억한다(기기별).
     분석 읽기로 새로 들어왔을 때만 그 장으로 내려가고, 같은 화면을 다시 그릴 때(읽음·퀴즈)는 움직이지 않는다 */
  let flowAt = '', flowTimer = 0, flowWatched = false;
  const flowSection = id => [...document.querySelectorAll('.bv-flow [data-flow-ch]')].find(s => s.dataset.flowCh === id);
  function flowBarBottom() {
    if (document.documentElement.classList.contains('curtain')) return 0;   // 폰 앱: 읽는 동안 메뉴가 접혀 있다
    const bar = document.querySelector('.bv-bar');
    return (parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight;
  }
  function landFlow() {
    const on = document.querySelector('.bv-flow') ? state.bookId : '';
    if (on === flowAt) return;
    flowAt = on;
    if (!on) return;
    if (!flowWatched) {
      flowWatched = true;
      window.addEventListener('scroll', () => { if (!flowTimer) flowTimer = setTimeout(trackFlow, 150); }, { passive: true });
      document.addEventListener('click', e => {   // 원문을 보고 돌아오면 그 단추가 있던 장으로 온다
        const b = e.target.closest('[data-flow-ch] :is([data-go],[data-open-source])');
        if (b) { clearTimeout(flowTimer); flowTimer = 0; markFlow(b.closest('[data-flow-ch]').dataset.flowCh); }
      }, true);
    }
    const id = state.chapterByBook[on];
    if (id && flowSection(id)) queueMicrotask(() => goFlow(id));   // 부른 쪽의 「맨 위로」 뒤에
  }
  function trackFlow() {
    flowTimer = 0;
    const secs = [...document.querySelectorAll('.bv-flow [data-flow-ch]')];
    if (!secs.length) return;
    const line = flowBarBottom() + 60;
    const now = secs.filter(s => s.getBoundingClientRect().top <= line).pop();
    if (now && now.dataset.flowCh !== state.chapterByBook[state.bookId]) markFlow(now.dataset.flowCh);
  }
  function markFlow(id) {
    state.chapterByBook[state.bookId] = id; saveState();
    document.querySelectorAll('.bv-nav > button').forEach(b => {
      const on = b.dataset.selectCh === id;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    revealActive();
  }
  function goFlow(id, find) {
    if (find || !document.querySelector('.bv-flow')) { flowAt = state.bookId; render(); }
    const sec = flowSection(id);
    if (!sec) return;
    window.scrollTo(0, window.scrollY + sec.getBoundingClientRect().top - flowBarBottom() - 8);
    markFlow(id);
    if (find) revealFound(find, sec);
  }
  function backToStart(id) {
    const el = document.getElementById(id);
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }
  function copyTextSafe(text) {
    function fallbackCopy() {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(ok ? '1페이지 마크다운 치트시트를 복사했습니다!' : '복사가 제한된 환경입니다. 인쇄 기능을 이용해 주세요.');
      } catch (e) {
        showToast('복사가 제한된 환경입니다. 인쇄 기능을 이용해 주세요.');
      }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => showToast('1페이지 마크다운 치트시트를 복사했습니다!'))
        .catch(() => fallbackCopy());
    } else {
      fallbackCopy();
    }
  }
  function renderBookChapters(book) {
    const over = chapterOverrideHtml(book);   // PC: 원문 화면
    if (over) return over;
    const currentId = state.chapterByBook[book.id] || book.chapters[0].id;
    const chIdx = Math.max(0, book.chapters.findIndex(c => c.id === currentId));
    const ch = book.chapters[chIdx];
    const isRead = !!state.readChapters[ch.id];
    const noteVal = state.notes[ch.id] || '';
    const selConcept = state.selectedConcept;

    function matchConcept(text) {
      if (!selConcept) return false;
      const tokens = selConcept.replace(/[()]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
      return tokens.some(t => text.includes(t.slice(0, Math.max(2, t.length - 1))));
    }

    return `
      <div class="study-layout">
        <details class="toc-panel" ${TOC_BESIDE.matches ? 'open' : ''}>
          <summary><span>📑 목차 트리</span><small>${book.chapters.filter(c => state.readChapters[c.id]).length}/${book.chapters.length} 완료</small></summary>
          ${book.chapters.map(c => {
            const done = !!state.readChapters[c.id];
            return `
              <button class="toc-item ${c.id === ch.id ? 'active' : ''}" data-select-ch="${c.id}">
                <span class="toc-check ${done ? 'done' : ''}">${done ? '✓' : ''}</span>
                <span>
                  <span style="display:block;font-size:var(--fs-xs);color:var(--text-soft);">${esc(c.no)}${c.pages ? ' · ' + esc(c.pages) : ''}</span>
                  <span>${esc(c.title)}</span>
                </span>
              </button>
            `;
          }).join('')}
        </details>

        <section class="card chapter-card" id="chapter-top">
          <div class="ch-head">
            <div>
              <div style="display:flex;gap:6px;align-items:center;">
                <span class="badge badge-primary">${esc(ch.no)}</span>
                ${ch.pages ? `<span class="badge badge-neutral">${esc(ch.pages)}</span>` : ''}
              </div>
              <h2>${esc(ch.title)}</h2>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button class="btn ${isRead ? 'btn-primary' : ''}" data-toggle-read="${ch.id}">
                ${isRead ? '✓ 읽음 완료됨' : '☐ 이 장 읽음 표시'}
              </button>
              ${sourceButtonHtml(book, chIdx)}
            </div>
          </div>

          ${ch.bridge ? `<div class="bridge-box"><strong>🔗 앞 장과의 고리:</strong> ${esc(ch.bridge)}</div>` : ''}

          <div class="concepts">
            <span>🔍 개념 → 근거 빠른 하이라이트:</span>
            ${(ch.concepts || []).map(cp => `
              <button class="btn btn-sm ${selConcept === cp ? 'btn-accent' : ''}" data-select-concept="${esc(cp)}">${esc(cp)}</button>
            `).join('')}
            ${selConcept ? `<button class="btn btn-sm" data-select-concept="">해제</button>` : ''}
          </div>

          <div class="arg-grid">
          <div class="arg-block wide"><h4>1. 핵심주제</h4><p style="margin:0;font-size:var(--fs-md);font-weight:700;">${esc(ch.theme)}</p></div>
          <div class="arg-block"><h4>2. 핵심 주장</h4><ul>${(ch.claims || []).map(x => `<li class="${matchConcept(x) ? 'highlight' : ''}">${esc(x)}</li>`).join('')}</ul></div>
          <div class="arg-block"><h4>3. 근거 및 원문 인용</h4><ul>${(ch.evidences || []).map(x => `<li class="${matchConcept(x) ? 'highlight' : ''}">${esc(x)}</li>`).join('')}</ul></div>
          ${(ch.cases || []).length ? `<div class="arg-block wide"><h4>4. 구체적 사례</h4><ul>${ch.cases.map(x => `<li class="${matchConcept(x) ? 'highlight' : ''}">${esc(x)}</li>`).join('')}</ul></div>` : ''}

            <div class="arg-block"><h4>5. 결론</h4><p style="margin:0;">${esc(ch.conclusion)}</p></div>
            <div class="arg-block"><h4>6. 시사점 & 업무 적용</h4><ul>${(ch.implications || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
          </div>

          ${ch.subChapters && ch.subChapters.length ? `
            <details class="sub-map">
              <summary>📋 이 장/막의 세부 목차 지도 보기 (${ch.subChapters.length}항목)</summary>
              <div class="table-wrap" style="margin-top:10px;">
                <table class="compare-table">
                  <thead><tr><th style="width:14%;">장/절</th><th style="width:26%;">제목</th><th>한 줄 요약</th>${ch.subChapters.some(x => x.bridge) ? '<th style="width:26%;">연결 고리</th>' : ''}</tr></thead>
                  <tbody>
                    ${ch.subChapters.map(sc => `
                      <tr>
                        <td class="axis-col">${esc(sc.no)}</td>
                        <td data-label="제목">${esc(sc.title)}</td>
                        <td data-label="한 줄 요약">${esc(sc.summary)}</td>
                        ${sc.bridge ? `<td data-label="연결 고리" style="color:var(--text-muted);">${esc(sc.bridge)}</td>` : ''}
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </details>
          ` : ''}

          <div class="note-block">
            <h4>💭 내 업무·관점에 적용할 질문</h4>
            <p style="margin:0 0 10px;font-weight:700;">${esc(ch.applyQuestion)}</p>
            <textarea class="field" aria-label="내 업무·관점에 적용할 질문 메모" data-note-ch="${ch.id}" rows="3"
              placeholder="내 생각이나 업무 적용 아이디어를 적어두면 이 브라우저에 자동 저장됩니다...">${esc(noteVal)}</textarea>
            <div style="font-size:var(--fs-xs);color:var(--text-soft);margin-top:4px;" class="note-status">${noteStatusHtml()}</div>
          </div>

          <div class="ch-nav">
            <button class="btn" ${chIdx === 0 ? 'disabled' : ''} data-select-ch="${chIdx > 0 ? book.chapters[chIdx - 1].id : ''}">◀ 이전 장</button>
            <button class="btn btn-primary" ${chIdx === book.chapters.length - 1 ? 'disabled' : ''} data-select-ch="${chIdx < book.chapters.length - 1 ? book.chapters[chIdx + 1].id : ''}">다음 장 ▶</button>
          </div>
        </section>
      </div>
    `;
  }

  /* ── 통합 책 화면(D-022): 「전체 목차 → 장마다 탭 하나 → 복습」 ──────────────────────────
     장 상세는 ch.detail(okf_detail.py, 분석 문장 그대로). detail 이 없는 예전 분석은 예전 칸을 같은 틀에 넣는다.
     성경은 예전 화면을 그대로 쓴다. 모양은 PC·폰이 같도록 여기서 한 번만 넣는다. */
  document.head.insertAdjacentHTML('beforeend', `<style>
  .bv-nav{gap:6px;align-items:stretch}
  .bv-nav>button{flex:0 0 150px;white-space:normal;text-align:left;font:inherit;font-size:var(--fs-xs);line-height:1.35;min-height:62px;padding:7px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface);color:var(--text);cursor:pointer}
  .bv-nav>button>small{display:flex;justify-content:space-between;color:var(--text-soft);font-size:13px}
  .bv-nav>button>span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-weight:700;overflow-wrap:anywhere}
  .bv-nav>button.active,.bv-nav>button.active>small{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
  .bv-nav>.bv-pin{flex-basis:64px;position:sticky;z-index:1;text-align:center;font-weight:800}
  .bv-nav>.bv-pin:first-child{left:calc(var(--gutter) * -1)}.bv-nav>.bv-pin:last-child{right:calc(var(--gutter) * -1)}
  .bv-find{margin:0 0 12px}.bv-find .field{width:100%;max-width:460px}
  .bv-hits button{display:block;width:100%;text-align:left;font:inherit;font-size:var(--fs-sm);color:var(--text);background:var(--surface);border:0;border-bottom:1px solid var(--border);padding:10px 12px;cursor:pointer;overflow-wrap:anywhere}
  .bv-hits mark,.bv-found{background:var(--warn-soft);color:inherit}
  .bv{overflow-wrap:anywhere;word-break:keep-all}
  .bv h2{margin:0 0 12px}.bv h3{font-size:var(--fs-md);margin:26px 0 10px}
  .bv p,.bv li{max-width:46em}.bv ul{margin:0;padding-left:20px}.bv li{margin-bottom:7px}
  .bv .bv-lead{font-size:var(--fs-lg);line-height:1.6;font-weight:700;margin:0 0 10px}
  .bv-cols{display:grid;grid-template-columns:minmax(0,1fr);gap:4px 30px}
  .bv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:10px}
  .bv-num{background:var(--primary-soft);border-radius:var(--radius-sm);padding:12px 14px;font-size:var(--fs-xs)}
  .bv-num b{display:block;font-size:var(--fs-lg);line-height:1.35;color:var(--primary)}
  .bv-case{background:var(--surface-2);border-radius:var(--radius-sm);padding:12px 14px;font-size:var(--fs-sm)}
  .bv-case b{display:block;color:var(--primary);margin-bottom:3px}
  .bv blockquote{margin:0 0 10px;padding:11px 14px;background:var(--accent-soft);border-left:4px solid var(--accent);border-radius:0 var(--radius-sm) var(--radius-sm) 0;font-size:var(--fs-sm)}
  .bv details{border:1px solid var(--border);border-radius:var(--radius-sm);margin-bottom:8px;background:var(--surface)}
  .bv summary{padding:11px 14px;cursor:pointer;font-weight:700}
  .bv summary small{display:block;font-weight:400;font-size:var(--fs-sm);color:var(--text-muted);margin-top:2px}
  .bv-in{padding:2px 14px 14px}.bv-in>h4{margin:14px 0 6px;font-size:var(--fs-sm);color:var(--primary)}
  .bv dl{margin:0}.bv dt{font-weight:700}.bv dd{margin:0 0 10px;font-size:var(--fs-sm);color:var(--text-muted)}
  .bv table{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}.bv td{padding:7px 6px;border-top:1px solid var(--border);vertical-align:top}.bv td:first-child{width:40%;color:var(--text-muted)}
  .bv-note{font-size:var(--fs-xs);color:var(--text-soft);margin:0 0 10px}.bv-ask{background:var(--primary-soft);border-radius:var(--radius-sm);padding:12px 14px}.bv-ask b{display:block;color:var(--primary)}
  .bv-toc button{display:grid;grid-template-columns:58px minmax(0,1fr) 20px;gap:2px 10px;width:100%;text-align:left;font:inherit;color:var(--text);background:none;border:0;border-bottom:1px solid var(--border);padding:12px 4px;cursor:pointer}
  .bv-toc button:hover{background:var(--surface-2)}.bv-toc em{font-style:normal;font-weight:700;font-size:var(--fs-sm);color:var(--accent)}
  .bv-toc small{grid-column:2;font-size:var(--fs-sm);color:var(--text-muted)}.bv-toc i{grid-row:1;grid-column:3;font-style:normal;color:var(--success);font-weight:800}
  .bv-bar{position:sticky;top:0;z-index:40;background:var(--bg);padding-top:6px}
  .bv-ways{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px;padding-bottom:6px}
  .bv-ways>button{font:inherit;font-weight:800;min-height:44px;padding:6px 4px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface);color:var(--text);cursor:pointer}
  .bv-ways>button.active{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
  @media (max-width:559px){.bv-ways>button:nth-child(4),.bv-ways>button:has(~button:nth-child(4)){font-size:14px;padding:6px 1px;white-space:nowrap;letter-spacing:-.02em}}
  .bv-nav>.bv-glance{flex-basis:84px;text-align:center;font-weight:800}
  .bv-tile{border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px}
  .bv-tile>b{display:block;font-size:var(--fs-md);line-height:1.45}.bv-tile>p{margin:4px 0 0}.bv-tile>blockquote{margin:10px 0 0}
  .bv blockquote>small{display:block;color:var(--text-muted);font-size:var(--fs-xs)}
  .bv-steps{counter-reset:s}.bv-steps>.bv-tile>b::before{counter-increment:s;content:counter(s) ". ";color:var(--primary)}
  .bv-tile>small,.bv-map em{color:var(--primary);font-style:normal;font-weight:700;font-size:var(--fs-sm)}
  .bv-map>div{border-top:1px solid var(--border);padding:12px 0}.bv-map em,.bv-map b{display:block}.bv-map p{margin:3px 0 0}
  .bv-flow>.bv{margin-bottom:14px}.bv-flow>.bv:last-child{min-height:calc(100vh - 150px)}
  .bv-act{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:16px 0 12px}
  @media (min-width:760px) and (min-height:501px){.bv-bar{top:64px}}
  @media (min-width:1000px){.bv-cols{grid-template-columns:minmax(0,1fr) 310px}.bv-cols>aside h3:first-child{margin-top:0}}
  </style>`);

  const isClassicBook = book => (book.sourceGrade || {}).label === '원문 권별 머리말 정리';   // 성경
  const isAppendix = id => String(id).endsWith('-ch-glossary');   // 용어 묶음 — 「복습」의 용어와 같은 내용
  const tabChapters = book => book.chapters.filter(c => !isAppendix(c.id));
  const bvText = t => esc(t).replaceAll('**', '').replace(/(\[p\.\s*\d+)\]\s*[~–-]\s*\[p\.\s*(\d+\])/g, '$1~$2').replace(/\[p\.\s*(\d+)(?:\s*[~\-–]\s*(?:p\.)?\s*(\d+))?\]/g, (_, a, b) => `(${a}${b ? '~' + b : ''}쪽)`).replace(/\(\((\d[\d~]*쪽)\)\)/g, '($1)');

  /* 제목에 책의 장 번호가 있으면 그것을 쓴다(자동 번호 「제5장」과 책의 「제3장」이 겹쳐 보이지 않게) */
  function chapterNames(list) {
    const own = list.map(c => c.title.match(/^((?:(?:제\s*\d+\s*[장부강막편]|\d+\s*[장부강막편](?=[\s_.:·,(/-])|부록(?=[\s_.:·-]))[\s_.:·,/-]*)+)(.+)$/));
    const num = list.map(c => c.title.match(/^(\d{1,3})[\s.]+(\D.*)$/));   // 「21 Persist …」처럼 절반 넘게 번호로 시작하는 책
    if (!own.some(Boolean) && num.filter(Boolean).length * 2 > list.length) num.forEach((m, i) => { own[i] = m; });
    const any = own.some(Boolean);
    return list.map((c, i) => own[i]
      ? { no: own[i][1].replace(/[\s_.:·,/-]+/g, ' ').trim(), title: own[i][2].trim() }
      : { no: any ? '' : c.no, title: c.title });
  }

  /* 장을 대표하는 한 문장을 분석 문장 가운데서 고른다. 「이 장은 ~로 시작해」 같은 안내 문장은 거르고, 없으면 크게 보이지 않는다 */
  function pickLead(text) {
    const s = String(text || '').split(/(?<=[가-힣][.?!]["'”’)]?)\s+/).filter(Boolean);
    const guide = /^(이\s?(장|절|책|부분|글)[은는에의]|다음|이어|앞선|먼저|우선|도식|특히|아울러|마지막으로|첫째|둘째|셋째|넷째|다섯째|여섯째|또한|여기서|도입부|원문)|절들|소제목|(시작해|시작한다|시작하며|이어진다|다룬다|살펴본다|소개한다|정리한다)\.?$|[?:]$/;
    const ok = s.map((x, i) => i).filter(i => !guide.test(s[i]) && s[i].length >= 25 && s[i].length <= 230);
    const strong = ok.filter(i => /결론|핵심은|요컨대|따라서|결국|즉,/.test(s[i]));
    const at = strong.length ? strong[strong.length - 1] : ok.length ? ok[ok.length - 1] : s.length === 1 ? 0 : -1;
    return at < 0 ? { lead: '', rest: s.join(' '), first: s[0] || '' }
      : { lead: s[at], rest: s.filter((_, i) => i !== at).join(' '), first: s[at] };
  }

  /* 예전 분석(detail 없음)도 같은 이름의 칸으로 맞춘다 */
  function chapterDetail(ch) {
    if (ch.detail) return ch.detail;
    return {
      lead: ch.theme, claims: ch.claims, data: ch.evidences, cases: ch.cases, conclusion: ch.conclusion, tips: ch.implications,
      subs: (ch.subChapters || []).map(s => ({ title: s.title, thesis: [s.summary, s.bridge].filter(Boolean).join(' ') })),
    };
  }

  const bvItem = x => { const [a, ...more] = String(x).split('\n'); return bvText(a) + (more.length ? `<ul>${more.map(m => `<li>${bvText(m)}</li>`).join('')}</ul>` : ''); };
  const bvList = a => `<ul>${a.map(x => `<li>${bvItem(x)}</li>`).join('')}</ul>`;
  const bvQuotes = a => a.map(q => `<blockquote>${bvItem(q)}</blockquote>`).join('');
  const bvCases = a => `<div class="bv-grid">${a.map(x => {
    const m = String(x).match(/^([^\n]{2,70}?)(?:\s+[—–]\s+|:\s+)([\s\S]+)$/);
    return `<div class="bv-case">${m ? `<b>${bvText(m[1])}</b>${bvItem(m[2])}` : bvItem(x)}</div>`;
  }).join('')}</div>`;
  const bvFacts = a => `<table>${a.map(f => `<tr><td>${bvText(f[0])}</td><td>${bvText(f[1])}${f[2] ? ` <small style="color:var(--text-soft);">${bvText(f[2])}</small>` : ''}</td></tr>`).join('')}</table>`;
  const bvFold = (title, html, sub) => `<details><summary>${title}${sub ? `<small>${sub}</small>` : ''}</summary><div class="bv-in">${html}</div></details>`;

  function subHtml(s) {
    const p = pickLead(s.thesis);
    return bvFold(bvText(s.title), [
      (p.lead ? p.rest : s.thesis) ? `<p>${bvText(p.lead ? p.rest : s.thesis)}</p>` : '',
      s.data ? `<h4>근거와 데이터</h4>${bvList(s.data)}` : '',
      s.cases ? `<h4>사례와 인물</h4>${bvCases(s.cases)}` : '',
      s.quotes ? `<h4>인용</h4>${bvQuotes(s.quotes)}` : '',
      s.subs ? s.subs.map(subHtml).join('') : '',
    ].join('') || '<p>더 자세한 내용은 없습니다.</p>', bvText(p.lead));
  }

  /* 읽기 층(D-025) — 분석을 바탕으로 다시 쓴 짧은 글. 있으면 먼저 보이고 분석 내용은 「자세히」에 둔다 */
  const readNote = '<p class="bv-note">분석을 바탕으로 다시 쓴 글입니다. 근거는 「자세히」와 원문에서 확인하세요.</p>';
  const readBookNote = '<p class="bv-note">분석을 바탕으로 다시 쓴 글입니다. 근거는 「분석 읽기」와 원문에서 확인하세요.</p>';
  const readQuote = q => q ? bvQuotes([`“${q}”`]) : '';
  function readBookHtml(r) {
    return [
      readBookNote,
      r.one ? `<p class="bv-lead">${bvText(r.one)}</p>` : '',
      r.frame ? `<h3>뼈대</h3>${r.frame.map(([k, v]) => `<p><b>${esc(k)}</b> · ${bvText(v)}</p>`).join('')}` : '',
      r.claims ? `<h3>이 책만의 주장</h3>${r.claims.map((c, i) => `<p><b>${i + 1}. ${bvText(c.title)}</b><br>${bvText(c.why)}</p>${readQuote(c.quote)}`).join('')}` : '',
      r.terms ? `<h3>핵심 용어</h3><dl>${r.terms.map(([k, v]) => `<dt>${bvText(k)}</dt><dd>${bvText(v)}</dd>`).join('')}</dl>` : '',
      r.todo ? `<h3>실천 점검표</h3>${bvList(r.todo)}` : '',
    ].join('');
  }
  const readBodyHtml = r => [
      `<p>${bvText(r.why)}</p>`,
      r.cases.length ? `<h3>기억할 사례</h3>${bvCases(r.cases)}` : '',
      r.quote ? `<h3>원문 한 문장</h3>${readQuote(r.quote)}` : '',
      r.ask ? `<p class="bv-ask"><b>스스로 답해 보기</b>${bvText(r.ask)}</p>` : '',
      (r.more || []).length ? bvFold(`핵심 사례·숫자 더 보기 (${r.more.length})`, bvCases(r.more)) : '',
      (r.versus || []).length ? `<h3>비교</h3><table>${r.versus.map(([a, b]) => `<tr><td>${bvText(a)}</td><td>→ ${bvText(b)}</td></tr>`).join('')}</table>` : '',
    ].join('');
  /* 절이 여럿인 장(깊은 읽기)은 절마다 접어 두고 주장만 먼저 보인다 */
  const readChapterHtml = (r, added) => (added ? readNote.replace('「자세히」와 ', '') : readNote) + (r.sections
    ? r.sections.map(s => bvFold(bvText(s.title), readBodyHtml(s), bvText(s.claim))).join('')
    : `<p class="bv-lead">${bvText(r.claim)}</p>${readBodyHtml(r)}`);
  const readTexts = r => (r.sections || [r]).flatMap(s => [s.title, s.claim, s.why, ...s.cases, s.quote, s.ask, ...(s.more || []), ...(s.versus || []).map(v => v.join(' → '))]);

  /* 두 갈래 읽기(D-030) — 읽기 층이 있는 책은 「5분 읽기 · 분석 읽기(장을 이어 붙임) · 복습」. 없는 책은 D-022 화면 그대로 */
  const hasFlow = book => Boolean(book.reading) && !isClassicBook(book);
  const tocHtml = (list, names) => `
        <div class="bv-toc">${list.map((c, i) => `
          <button data-select-ch="${esc(c.id)}"><em>${esc(names[i].no || '·')}</em><b>${esc(names[i].title)}</b><i>${state.readChapters[c.id] ? '✓' : ''}</i>
            <small>${bvText(c.read ? c.read.claim : c.detail ? pickLead(c.detail.thesis || ((c.detail.subs || [])[0] || {}).thesis).first : c.theme)}</small></button>`).join('')}
        </div>`;
  const extraHtml = book => (book.extraSections || []).length ? `<h3>머리말·맺음말 등</h3>${book.extraSections.map(x => subHtml(Object.assign({ title: x.title }, x.detail))).join('')}` : '';
  function overviewParts(book) {
    const points = book.summaryPoints || [], bs = book.bookSummary || {};
    const lead = points[0] || book.oneLineSummary;
    const intro = points.length && bs.sourceType !== 'web' ? '' : [bs.bookIntro, bs.publisherReview].filter(Boolean).join('\n\n');
    const summary = `<p class="bv-lead">${bvText(lead)}</p>
        ${points.length > 1 ? bvList(points.slice(1)) : book.deeperMeaning && book.deeperMeaning !== lead ? `<p>${bvText(book.deeperMeaning)}</p>` : ''}`;
    const about = `${intro ? `<h3>책소개</h3>${bvFold(`책소개와 서평 펼치기`, `<div class="prose" style="white-space:pre-line;">${esc(intro)}</div>`, esc(bs.sourceName || ''))}` : ''}
        ${/^https?:/.test(bs.sourceUrl || '') ? `<p><a href="${esc(bs.sourceUrl)}" target="_blank" rel="noopener noreferrer">책소개 원문 보기 ↗</a></p>` : ''}`;
    return { summary, about };
  }
  function renderUnifiedOverview(book) {
    const { summary, about } = overviewParts(book);
    if (hasFlow(book)) return `
      <section class="card bv">
        <h2>5분 읽기</h2>
        ${readBookHtml(book.reading)}
        <p style="margin:22px 0 0;"><button class="btn btn-primary" data-book-tab="chapters">분석 읽기로 이어 읽기 ▶</button></p>
        ${about}
      </section>`;
    const list = tabChapters(book), names = chapterNames(list);
    return `
      <section class="card bv">
        <h2>이 책이 말하는 것</h2>
        ${summary + about}
        <h3>목차순 핵심</h3>${tocHtml(list, names)}
        ${extraHtml(book)}
      </section>`;
  }

  /* 분석 읽기 — 목차 → 1장부터 끝 장까지 한 화면. 테마 칸은 이름과 설명이 안 맞아 뺐다(D-030) */
  function renderFlow(book) {
    const over = chapterOverrideHtml(book);   // PC: 원문 화면
    if (over) return over;
    const list = tabChapters(book), names = chapterNames(list);
    return `
      <div class="bv-flow">
      <section class="card bv">
        <h2>목차</h2>${tocHtml(list, names)}
        ${bvFold('자세히 — 분석 요약', overviewParts(book).summary)}
        ${extraHtml(book)}
      </section>
      ${list.map((c, i) => chapterHtml(book, list, names, i, true)).join('')}
      </div>`;
  }

  function renderUnifiedChapter(book) {
    const over = chapterOverrideHtml(book);   // PC: 원문 화면
    if (over) return over;
    const list = tabChapters(book), names = chapterNames(list);
    return chapterHtml(book, list, names, Math.max(0, list.findIndex(c => c.id === state.chapterByBook[book.id])), false);
  }
  /* 장 한 개. flow: 분석 읽기에서 이어 붙이는 장(이전·다음 단추 없이 메모·자세히·퀴즈를 접는다) */
  function chapterHtml(book, list, names, i, flow) {
    const ch = list[i], d = chapterDetail(ch), isRead = !!state.readChapters[ch.id];
    const p = d.lead ? { lead: d.lead, rest: '' } : pickLead(d.thesis);
    const facts = d.facts || [], quotes = d.quotes || [];
    const nums = facts.filter(f => /\d/.test(f[1]) && f[1].length <= 34 && !/ISBN|출간|발행|출판|가격|정가|쇄/i.test(f[0])).slice(0, 4);
    const all = JSON.stringify(d);
    const terms = getBookGlossaryList(book).filter(g => { const k = g.term.split(/[(/]/)[0].trim(); return k.length >= 2 && all.includes(k); }).slice(0, 6);
    const quiz = (book.quizzes || []).filter(q => q.chapterId === ch.id);
    const go = (k, cls, label) => k < 0 || k >= list.length ? '<span></span>' : `<button class="btn ${cls}" data-select-ch="${esc(list[k].id)}">${label}</button>`;
    const tips = ch.read ? (d.tips || []).filter(t => !(d.data || []).includes(t)) : d.tips || [];   // 읽기 글이 있는 장은 근거와 같은 시사점을 뺀다
    const memo = `
            ${flow ? '' : '<h3>내 메모</h3>'}
            ${!ch.read && !ch.detail && ch.applyQuestion ? `<p style="font-size:var(--fs-sm);">${esc(ch.applyQuestion)}</p>` : ''}
            <textarea class="field" style="width:100%;" aria-label="이 장에 대한 내 메모" data-note-ch="${esc(ch.id)}" rows="4" placeholder="내 업무에 적용할 점을 적어 두세요">${esc(state.notes[ch.id] || '')}</textarea>
            <div style="font-size:var(--fs-xs);color:var(--text-soft);" class="note-status">${noteStatusHtml()}</div>
`;
    const full = `
        <div class="bv-cols">
          <div>
            ${p.lead ? `<p class="bv-lead">${bvText(p.lead)}</p>` : ''}
            ${p.rest ? `<p>${bvText(p.rest)}</p>` : ''}
            ${nums.length ? `<div class="bv-grid" style="margin-top:16px;">${nums.map(f => `<div class="bv-num"><b>${bvText(f[1])}</b>${bvText(f[0])}</div>`).join('')}</div>` : ''}
            ${(d.claims || []).length ? `<h3>핵심 주장</h3>${bvList(d.claims)}` : ''}
            ${(d.subs || []).length ? `<h3>절별 핵심</h3>${d.subs.map(subHtml).join('')}` : ''}
            ${(d.data || []).length ? `<h3>근거와 데이터</h3>${d.data.length > 6 ? bvList(d.data.slice(0, 5)) + bvFold(`나머지 ${d.data.length - 5}건 더 보기`, bvList(d.data.slice(5))) : bvList(d.data)}` : ''}
            ${(d.cases || []).length ? `<h3>사례와 인물</h3>${bvCases(d.cases)}` : ''}
            ${d.conclusion ? `<h3>결론</h3><p>${bvText(d.conclusion)}</p>` : ''}
            ${tips.length ? `<h3>시사점</h3>${bvList(tips)}` : ''}
            ${facts.length ? `<h3>숫자와 사실</h3>${bvFold(`이 장의 사실 ${facts.length}건 모두 보기`, bvFacts(facts))}` : ''}
          </div>
          <aside>
            ${quotes.length ? `<h3>기억할 문장</h3>${bvQuotes(quotes.slice(0, 2))}${quotes.length > 2 ? bvFold(`인용 ${quotes.length - 2}개 더 보기`, bvQuotes(quotes.slice(2))) : ''}` : ''}
            ${terms.length ? `<h3>이 장의 용어</h3><dl>${terms.map(g => `<dt>${esc(g.term)}</dt><dd>${bvText(g.definition)}</dd>`).join('')}</dl>` : ''}
            ${ch.read || flow ? '' : memo}
          </aside>
        </div>
`;
    if (flow) return `
      <section class="card bv" data-flow-ch="${esc(ch.id)}">
        <div style="font-size:var(--fs-sm);color:var(--text-soft);">${esc([names[i].no, `${i + 1}/${list.length}`, ch.pages].filter(Boolean).join(' · '))}</div>
        <h2>${esc(names[i].title)}</h2>
        ${ch.read ? readChapterHtml(ch.read, ch.added) : (p.lead ? `<p class="bv-lead">${bvText(p.lead)}</p>` : '') + (p.rest ? `<p>${bvText(p.rest)}</p>` : '') || bvList((d.claims || []).slice(0, 3))}
        <div class="bv-act">
          <button class="btn ${isRead ? 'btn-primary' : ''}" data-toggle-read="${esc(ch.id)}">${isRead ? '✓ 읽음' : '읽음으로 표시'}</button>
          ${sourceButtonHtml(book, book.chapters.indexOf(ch))}
        </div>
        ${bvFold('내 메모', memo).replace('<details>', String(state.notes[ch.id] || '').trim() ? '<details open>' : '<details>')}
        ${ch.added ? '' : bvFold('자세히 — 분석 내용 전부', full)}
        ${quiz.length ? bvFold(`이 장의 퀴즈 ${quiz.length}문항`, `<div class="stack">${quiz.map(q => renderQuizCard(q, book.quizzes.indexOf(q), null)).join('')}</div>`) : ''}
        ${i === list.length - 1 ? '<p style="margin:18px 0 0;"><button class="btn btn-primary" data-book-tab="review">복습하기 ▶</button></p>' : ''}
      </section>`;
    return `
      <section class="card bv" id="chapter-top">
        <div class="ch-head">
          <div>
            <div style="font-size:var(--fs-sm);color:var(--text-soft);">${esc([names[i].no, `${i + 1}/${list.length}`, ch.pages].filter(Boolean).join(' · '))}</div>
            <h2>${esc(names[i].title)}</h2>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button class="btn ${isRead ? 'btn-primary' : ''}" data-toggle-read="${esc(ch.id)}">${isRead ? '✓ 읽음' : '읽음으로 표시'}</button>
            ${sourceButtonHtml(book, book.chapters.indexOf(ch))}
          </div>
        </div>
        ${ch.read ? readChapterHtml(ch.read) + memo + bvFold('자세히 — 분석 내용 전부', full) : full}
        ${quiz.length ? `<h3>이 장의 퀴즈</h3><div class="stack">${quiz.map(q => renderQuizCard(q, book.quizzes.indexOf(q), null)).join('')}</div>` : ''}
        <div class="ch-nav">
          ${go(i - 1, '', '◀ 이전 장')}
          ${i === list.length - 1 ? '<button class="btn btn-primary" data-book-tab="review">복습하기 ▶</button>' : go(i + 1, 'btn-primary', '다음 장 ▶')}
        </div>
      </section>`;
  }

  function renderUnifiedReview(book) {
    const now = new Set(tabChapters(book).map(c => c.id));
    const old = Object.keys(state.notes).filter(id => id.startsWith(book.id + '-') && !now.has(id) && String(state.notes[id]).trim());
    const facts = book.looseFacts || [];
    return `
      ${(book.quizzes || []).length ? renderBookQuiz(book) : ''}
      <div style="margin-top:22px;">${(book.memoryQuotes || []).length ? renderBookQuotes(book) : ''}</div>
      <div style="margin-top:22px;">${renderBookGlossary(book)}</div>
      ${facts.length || old.length ? `<section class="card bv" style="margin-top:22px;">
        ${facts.length ? `<h2>책 전체의 숫자와 사실</h2><p>어느 장인지 분석에 적혀 있지 않은 사실입니다. 장이 정해진 사실은 각 장에 있습니다.</p>${bvFold(`사실 ${facts.length}건 보기`, bvFacts(facts))}` : ''}
        ${old.length ? `<h2>이전 목차에서 쓴 메모</h2><p>책 분석이 바뀌어 목차에서 빠진 장의 메모입니다.</p>${old.map(id => `<blockquote style="white-space:pre-line;">${esc(state.notes[id])}</blockquote>`).join('')}` : ''}
      </section>` : ''}`;
  }

  /* 한눈에 보기(D-032) — 노트북LM 이 정리한 글. 원문과 맞춰 본 인용만 있다(engine/glance_layer.py) */
  const glanceTile = ([icon, title, desc, quote, where]) => `
          <div class="bv-tile"><b>${icon ? `<span aria-hidden="true">${esc(icon)}</span> ` : ''}${bvText(title)}</b><p>${bvText(desc)}</p>${quote ? `<blockquote>“${bvText(quote)}”${where ? `<small>${esc(where)}</small>` : ''}</blockquote>` : ''}</div>`;
  function renderGlance(g) {
    const tiles = list => `<div class="bv-grid">${list.map(glanceTile).join('')}</div>`;
    return `
      <section class="card bv">
        <h2>한눈에 보기</h2>
        <p class="bv-note">AI(노트북LM)가 이 책을 읽고 정리한 글입니다${g.made ? `(${esc(g.made)})` : ''}. 인용은 원문과 맞춰 보았고, 설명은 원문에서 확인하세요.</p>
        ${g.one ? `<p class="bv-lead">${bvText(g.one)}</p>` : ''}
        ${g.notes.length ? `<h3>시각 노트</h3>${tiles(g.notes)}` : ''}
        ${g.ideas.length ? `<h3>핵심 아이디어</h3>${tiles(g.ideas)}` : ''}
        ${g.steps.length || g.chapters.length ? '<h3>장 지도</h3><p class="bv-note">장 번호는 노트북LM이 나눈 순서라 「분석 읽기」의 장과 다를 수 있습니다.</p>' : ''}
        ${g.steps.length ? `<div class="bv-grid bv-steps">${g.steps.map(([title, desc, span]) => `<div class="bv-tile"><b>${bvText(title)}</b>${span ? `<small>${esc(span)}</small>` : ''}<p>${bvText(desc)}</p></div>`).join('')}</div>` : ''}
        ${g.chapters.length ? `<div class="bv-map" style="margin-top:14px;">${g.chapters.map(([no, title, summary]) => `<div>${no ? `<em>${esc(no)}</em>` : ''}<b>${bvText(title)}</b>${summary ? `<p>${bvText(summary)}</p>` : ''}</div>`).join('')}</div>` : ''}
      </section>`;
  }

  /* 예전 값 quiz·quotes·glossary 도 복습. 한눈에 보기 글이 없는 책이면 첫 화면으로 */
  const unifiedTab = book => state.bookTab === 'glance' ? (book.glance ? 'glance' : 'overview') : state.bookTab === 'overview' || state.bookTab === 'chapters' ? state.bookTab : 'review';

  function renderUnifiedBody(book) {
    const tab = unifiedTab(book), list = tabChapters(book), names = chapterNames(list);
    const cur = tab === 'chapters' ? (list.find(c => c.id === state.chapterByBook[book.id]) || list[0]).id : '';
    const flow = hasFlow(book);
    const strip = list.map((c, i) => `<button class="${c.id === cur ? 'active' : ''}" ${c.id === cur ? 'aria-current="true"' : ''} data-select-ch="${esc(c.id)}"><small>${esc(names[i].no || `${i + 1}/${list.length}`)}<b>${state.readChapters[c.id] ? '✓' : ''}</b></small><span>${esc(names[i].title)}</span></button>`).join('');
    return `
      <div class="bv-find no-print">
        <input id="book-find" class="field field-search" type="search" autocomplete="off" aria-label="이 책에서 찾기" placeholder="🔍 이 책에서 인물·사례·용어 찾기" />
        <div id="book-hits" class="bv-hits" aria-live="polite"></div>
      </div>
      ${flow ? `<div class="bv-bar no-print">
        <div class="bv-ways">${[['overview', '5분 읽기'], ...(book.glance ? [['glance', '한눈에 보기']] : []), ['chapters', '분석 읽기'], ['review', '복습']].map(([v, label]) => `<button class="${v === tab ? 'active' : ''}" ${v === tab ? 'aria-current="true"' : ''} data-book-tab="${v}">${label}</button>`).join('')}</div>
        ${tab === 'chapters' ? `<div class="subtabs scroll-x bv-nav">${strip}</div>` : ''}
      </div>` : `<div class="subtabs scroll-x no-print bv-nav">
        <button class="bv-pin ${tab === 'overview' ? 'active' : ''}" data-book-tab="overview">전체<br>목차</button>
        ${book.glance ? `<button class="bv-glance ${tab === 'glance' ? 'active' : ''}" data-book-tab="glance">한눈에<br>보기</button>` : ''}
        ${strip}
        <button class="bv-pin ${tab === 'review' ? 'active' : ''}" data-book-tab="review">복습</button>
      </div>`}
      <div class="tab-body">${tab === 'overview' ? renderUnifiedOverview(book) : tab === 'glance' ? renderGlance(book.glance) : tab === 'chapters' ? (flow ? renderFlow(book) : renderUnifiedChapter(book)) : renderUnifiedReview(book)}</div>`;
  }

  /* 책 안 찾기 — 저장하지 않는다. 결과를 누르면 그 장을 열고 접힌 자리까지 펼친다 */
  function detailTexts(d) {
    return [d.title, d.lead, d.thesis, d.conclusion, ...['claims', 'data', 'cases', 'quotes', 'tips'].flatMap(k => d[k] || []),
      ...(d.facts || []).map(f => f.slice(0, 2).join(' ')), ...(d.subs || []).flatMap(detailTexts)].filter(Boolean);
  }
  function handleBookInput(el) {
    if (el.id !== 'book-find') return false;
    const book = getBook(state.bookId), q = el.value.trim(), box = document.getElementById('book-hits');
    if (q.length < 2) { box.innerHTML = ''; return true; }
    const list = tabChapters(book), names = chapterNames(list), low = q.toLowerCase();
    const row = (to, name, texts) => {
      const hit = texts.filter(t => (t || '').toLowerCase().includes(low));
      if (!hit.length) return '';
      const t = hit[0].replace(/\n/g, ' '), at = t.toLowerCase().indexOf(low);
      return `<button ${to} data-find="${esc(q)}"><b>${esc(name)}</b> · ${hit.length}곳<br>${esc((at > 40 ? '…' : '') + t.slice(Math.max(0, at - 40), at))}<mark>${esc(t.slice(at, at + q.length))}</mark>${esc(t.slice(at + q.length, at + 90))}</button>`;
    };
    const g = book.glance;
    box.innerHTML = (g ? row('data-book-tab="glance"', '한눈에 보기', [g.one, ...g.notes.flatMap(x => x.slice(1, 4)), ...g.ideas.flatMap(x => x.slice(1, 4)), ...g.steps.flatMap(x => x.slice(0, 2)), ...g.chapters.flatMap(x => x.slice(1))]) : '') + list.map((c, i) => {
      const r = c.read;
      return row(`data-select-ch="${esc(c.id)}"`, [names[i].no, names[i].title].filter(Boolean).join(' '), [c.title, ...(r ? readTexts(r) : []), ...detailTexts(chapterDetail(c))]);
    }).join('') || '<p style="padding:8px 4px;margin:0;">이 책의 분석에는 찾는 말이 없습니다.</p>';
    return true;
  }
  function revealFound(q, root = document.getElementById('chapter-top')) {
    const low = q.toLowerCase();
    const el = [...root.querySelectorAll(':is(p,li,b,td,blockquote,summary,h2,dd,.bv-case)')].filter(x => x.textContent.toLowerCase().includes(low)).find(x => ![...x.children].some(c => c.textContent.toLowerCase().includes(low) && /^(LI|UL|P)$/.test(c.tagName)));
    if (!el) return;
    for (let p = el.closest('details'); p; p = p.parentElement.closest('details')) p.open = true;
    el.classList.add('bv-found');
    el.scrollIntoView({ block: 'center' });
  }
  /* 읽음·퀴즈를 눌러 다시 그려도 펼쳐 둔 자리는 그대로 둔다 */
  function renderKeepOpen() {
    const open = [...document.querySelectorAll('.tab-body details')].map(d => d.open), y = window.scrollY;
    render();
    document.querySelectorAll('.tab-body details').forEach((d, i) => { if (open[i] !== undefined) d.open = open[i]; });
    window.scrollTo(0, y);   // 다시 그리는 동안 접혔던 만큼 화면이 밀리지 않게
  }

  function renderBookView() {
    const book = getBook(state.bookId);
    if (!book) return '<div class="card">도서 데이터가 없습니다.</div>';
    const wait = bookLoadingHtml(book);   // PC: 책 데이터 불러오는 중
    if (wait) return wait;

    const m = bookMetrics(book);
    const pct = m.totalCh ? Math.round((m.readCh / m.totalCh) * 100) : 0;

    const glossaryCnt = getBookGlossaryList(book).length;
    let tabBody = '';   // 아래 다섯 탭은 성경만 쓴다(D-022)
    if (!isClassicBook(book)) tabBody = '';
    else if (state.bookTab === 'review') tabBody = renderBookQuiz(book);
    else if (state.bookTab === 'overview') tabBody = renderBookOverview(book);
    else if (state.bookTab === 'chapters') tabBody = renderBookChapters(book);
    else if (state.bookTab === 'quiz') tabBody = renderBookQuiz(book);
    else if (state.bookTab === 'quotes') tabBody = renderBookQuotes(book);
    else if (state.bookTab === 'glossary') tabBody = renderBookGlossary(book);

    return `
      <section class="card book-head">
          <div class="book-title">
            <div class="book-tags" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px;">
              ${backButtonHtml()}
              <span class="badge ${gradeBadgeClass(book.sourceGrade.level)}">${esc(book.sourceGrade.label)}</span>
            </div>
            <h1>${esc(book.title)}</h1>
            <div class="book-meta">${esc(book.author)}${book.subtitle ? ' · ' + esc(book.subtitle) : ''}</div>
            <div style="font-size:var(--fs-xs);color:var(--text-soft);margin-top:4px;">${esc(book.sourceGrade.detail)}</div>
          </div>
          <div class="no-print">
            <label for="book-switcher" style="display:block;font-size:var(--fs-xs);font-weight:700;color:var(--text-soft);margin-bottom:4px;">도서 빠른 전환 (${switchBooks().length}권)</label>
            <select id="book-switcher" class="field">
              ${switchBooks().map((b, i) => `<option value="${switchValue(b, i)}" ${b.id === book.id ? 'selected' : ''}>${esc(b.author)} — ${esc(b.title)}</option>`).join('')}
            </select>
            <div style="margin-top:10px;font-size:var(--fs-xs);color:var(--text-muted);display:flex;justify-content:space-between;">
              <span>목차 진도 ${m.readCh}/${m.totalCh}</span><span>${pct}%</span>
            </div>
            <div class="progress-track" style="margin-top:4px;"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
      </section>

      <div class="book-layout" id="book-layout">
      ${!isClassicBook(book) ? renderUnifiedBody(book) : `<div class="subtabs scroll-x no-print">
        <button class="subtab ${state.bookTab === 'overview' ? 'active' : ''}" data-book-tab="overview">① 한눈에 보기</button>
        <button class="subtab ${state.bookTab === 'chapters' ? 'active' : ''}" data-book-tab="chapters">② 목차별 학습 (${m.readCh}/${m.totalCh})</button>
        <button class="subtab ${state.bookTab === 'quiz' ? 'active' : ''}" data-book-tab="quiz">③ 퀴즈 & 오답노트 (${m.correctQ}/${m.totalQ})</button>
        <button class="subtab ${state.bookTab === 'quotes' ? 'active' : ''}" data-book-tab="quotes">④ 기억 문장 보관함 (${m.totalM})</button>
        <button class="subtab ${state.bookTab === 'glossary' ? 'active' : ''}" data-book-tab="glossary">⑤ 주요 용어·영문 사전 (${glossaryCnt})</button>
      </div>


      <div class="tab-body">${tabBody}</div>`}
      </div>
    `;
  }

  /* 책 화면 단추 처리 — 처리했으면 true. PC·폰 모두 click 처리 맨 앞쪽에서 부른다 */
  function handleBookClick(t) {
    if (t.dataset.glossaryFilter) { uiSearch.glossaryFilter = t.dataset.glossaryFilter; render(); return true; }
    if (t.dataset.bookTab) { state.bookTab = t.dataset.bookTab; state.selectedConcept = null; saveState(); render(); backToStart('book-layout'); if (t.dataset.find) revealFound(t.dataset.find, document.querySelector('.tab-body')); return true; }
    if (t.dataset.selectIdea) { state.selectedIdeaId = t.dataset.selectIdea; render(); return true; }
    if ((t.dataset.selectCh || t.dataset.jumpChapter) && hasFlow(getBook(state.bookId))) {
      const id = t.dataset.selectCh || t.dataset.jumpChapter;
      state.bookTab = 'chapters'; state.selectedConcept = null;
      goFlow(id, t.dataset.find); return true;
    }
    if (t.dataset.selectCh) {
      state.bookTab = 'chapters'; state.chapterByBook[state.bookId] = t.dataset.selectCh; state.selectedConcept = null;
      saveState(); render(); backToStart('book-layout'); if (t.dataset.find) revealFound(t.dataset.find); return true;
    }
    if (t.dataset.jumpChapter) {
      state.bookTab = 'chapters'; state.chapterByBook[state.bookId] = t.dataset.jumpChapter; state.selectedConcept = null;
      saveState(); render(); window.scrollTo(0, 0); return true;
    }
    if (t.dataset.toggleRead) {
      const id = t.dataset.toggleRead; state.readChapters[id] = !state.readChapters[id];
      saveState(); renderKeepOpen(); showToast(state.readChapters[id] ? '이 장을 읽음 완료로 표시했습니다 ✓' : '읽음 표시를 해제했습니다.'); return true;
    }
    if ('selectConcept' in t.dataset) {
      const cp = t.dataset.selectConcept;
      state.selectedConcept = state.selectedConcept === cp ? null : (cp || null); render(); return true;
    }
    if (t.dataset.quizId) { state.quizAnswers[t.dataset.quizId] = Number(t.dataset.optIdx); saveState(); renderKeepOpen(); return true; }
    if (t.dataset.quizFilter) { state.quizFilter = t.dataset.quizFilter; render(); return true; }
    if (t.dataset.retryWrong) {
      const book = getBook(t.dataset.retryWrong);
      book.quizzes.forEach(q => { if (state.quizAnswers[q.id] !== undefined && state.quizAnswers[q.id] !== q.answer) delete state.quizAnswers[q.id]; });
      state.quizFilter = 'unanswered'; saveState(); render(); showToast('오답 문항을 초기화했습니다.'); return true;
    }
    if (t.dataset.resetQuiz) {
      const book = getBook(t.dataset.resetQuiz);
      book.quizzes.forEach(q => delete state.quizAnswers[q.id]);
      state.quizFilter = 'all'; saveState(); render(); showToast('이 책의 퀴즈를 초기화했습니다.'); return true;
    }
    if (t.dataset.quoteTag) { state.quoteTag = t.dataset.quoteTag; state.flashIndex = 0; state.flashRevealed = false; render(); return true; }
    if (t.dataset.quoteMode) { state.quoteMode = t.dataset.quoteMode; state.flashRevealed = false; render(); return true; }
    if (t.id === 'btn-flash-reveal') { state.flashRevealed = true; render(); return true; }
    if (t.dataset.flashNav) {
      const book = getBook(state.bookId);
      const filtered = state.quoteTag === 'ALL' ? book.memoryQuotes : book.memoryQuotes.filter(m => (m.tags || []).includes(state.quoteTag));
      if (filtered.length) { state.flashIndex = (state.flashIndex + Number(t.dataset.flashNav) + filtered.length) % filtered.length; state.flashRevealed = false; render(); }
      return true;
    }
    if (t.id === 'btn-copy-cheatsheet') {
      const book = getBook(state.bookId);
      const md = [
        `# ${book.title} (${book.author}) — 1페이지 기억 치트시트`,
        '', `> **핵심 요약:** ${book.oneLineSummary}`, '', '## 핵심 기억 문장 & 단서',
        ...(book.memoryQuotes || []).map((m, i) => `${i + 1}. **${m.chapterLabel}**\n   - 원문: ${m.quote}\n   - 1줄 메시지: ${m.message}\n   - 단서: [${(m.cues.keywords || []).join(', ')}] / ${m.cues.situation}`)
      ].join('\n');
      copyTextSafe(md);
      return true;
    }
    if (t.id === 'btn-print-cheatsheet') { window.print(); return true; }
    return false;
  }

  /* 공용 책 화면(book_view.js)의 폰 쪽 자리 */
  const chapterOverrideHtml = () => '';
  const noteStatusHtml = () => '폰에 자동 저장 · ' + esc(backupLabel());
  const bookLoadingHtml = () => '';
  const backButtonHtml = () => '<button class="btn btn-sm no-print" data-go="">← 책 목록</button>';
  const switchBooks = () => allBooks;
  const switchValue = (b, i) => i;








  // 보기 순서를 문항마다 정해진 방식으로 섞는다. 저장하는 답은 원래 번호라 기존 풀이 기록이 유지된다.
  // O/X 와, 해설이 "3번" 처럼 번호를 가리키는 문항은 섞지 않는다.
  function optionOrder(q) {
    const order = q.options.map((_, i) => i);
    if (order.length < 3 || /\d\s*번|[①②③④]/.test(q.explanation || '')) return order;
    let h = 2166136261;
    for (const c of q.id) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    for (let i = order.length - 1; i > 0; i--) {
      h = Math.imul(h ^ (h >>> 15), 2246822519) + i;
      const j = ((h ^ (h >>> 13)) >>> 0) % (i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  }










  /* 뒤로 가기로 되살릴 화면: 고른 탭·장·분류와 펼친 자리. 읽음·퀴즈 답·메모 같은 기록은 넣지 않는다 */
  const PLACE = ['bookTab', 'selectedConcept', 'selectedIdeaId', 'quoteTag', 'quoteMode', 'flashIndex', 'quizFilter'];
  const folds = () => [...document.querySelectorAll('#view details')];
  const place = () => ({ ...Object.fromEntries(PLACE.map(k => [k, state[k]])), ch: state.chapterByBook[state.bookId], glossary: uiSearch.glossaryFilter });
  const shot = () => ({ y: window.scrollY, book: { id: state.bookId, place: place(), open: folds().map(d => d.open) } });
  function putBack({ place: { ch, glossary, ...picked }, open }) {
    Object.assign(state, picked); uiSearch.glossaryFilter = glossary;
    if (ch) state.chapterByBook[state.bookId] = ch;
    state.flashRevealed = false; saveState();
    flowAt = state.bookId;   // 읽던 장으로 내려가지 않고 보던 자리로 간다(index.html 이 맞춘다)
    render();
    folds().forEach((d, i) => { d.open = Boolean(open[i]); });
  }

  /* 책 화면을 연다. 다른 책으로 바뀌면 허브에서 책을 열 때처럼 선택 상태를 비운다 */
  function open(books, idx, was) {
    allBooks = books; bookIdx = idx; book = books[idx];
    if (state.bookId !== book.id) {
      state.bookId = book.id; state.bookTab = 'overview'; state.selectedIdeaId = null;
      state.selectedConcept = null; state.quoteTag = 'ALL'; state.flashIndex = 0; state.flashRevealed = false;
      saveState();
    }
    if (was?.id === book.id) return putBack(was);   // 뒤로 가기
    flowAt = '';   // 목록·원문에서 돌아오면 읽던 장으로 내려간다
    render();
  }

  const view = document.getElementById('view');
  view.addEventListener('click', e => {
    if (!onBookScreen()) return;
    const was = shot(), fold = e.target.closest('summary')?.parentElement;
    const moved = () => { const now = shot(); history.replaceState(was, ''); history.pushState(now, ''); };
    if (fold) return void setTimeout(() => { if (fold.open && fold.isConnected) moved(); });
    const t = e.target.closest('button');
    if (!t) return;

    if (handleBookClick(t)) {
      if (JSON.stringify(place()) !== JSON.stringify(was.book.place) || Math.abs(window.scrollY - was.y) > 100) moved();
      return;
    }
  });
  view.addEventListener('change', e => {
    if (!onBookScreen()) return;
    if (e.target.id === 'book-switcher') { history.replaceState(shot(), ''); location.hash = e.target.value; }
  });
  view.addEventListener('input', e => {
    if (!onBookScreen()) return;
    if (handleBookInput(e.target)) return;
    if (e.target.id === 'glossary-search') {
      uiSearch.glossaryQ = e.target.value;
      updateGlossaryListPartial();
      return;
    }
    if (e.target.dataset.noteCh) {
      state.notes[e.target.dataset.noteCh] = e.target.value;
      saveState();
      const st = e.target.nextElementSibling;
      if (st) st.textContent = '✓ 방금 폰에 저장됨 · ' + backupLabel();
    }
  });

  /* 커튼 메뉴 — 위쪽 고정 메뉴를 내려 읽을 때 접고, 손으로 위로 조금 올리면 글 위에 내린다. 메뉴 자리는 그대로라 글이 밀리지 않는다.
     장 바로 가기·찾기처럼 프로그램이 옮긴 스크롤(byHand 아님)에서는 접어 두어 제목을 가리지 않는다 */
  const page = document.documentElement;
  let menuY = 0, pageW = innerWidth, byHand = false, onMenu = false;
  const menuBar = () => view.querySelector('.bv-bar, .book-layout > .subtabs');
  const pageY = () => Math.max(0, Math.min(window.scrollY, page.scrollHeight - innerHeight));   // 맨 위·맨 아래에서 튕긴 만큼은 뺀다
  function curtain() {
    const bar = menuBar(), y = pageY(), d = y - menuY, up = page.classList.contains('menu-up');
    const past = bar && getComputedStyle(bar).position === 'sticky' && bar.nextElementSibling.getBoundingClientRect().top <= 0;   // 메뉴의 원래 자리를 지나 내려왔나
    if (!past) { page.classList.remove('menu-up'); menuY = y; return; }
    if (onMenu || bar.querySelector(':focus-visible')) { menuY = y; return; }   // 메뉴를 쓰는 동안
    if (!byHand) {
      if (Math.abs(d) > 2 && !document.activeElement.matches('textarea, input')) page.classList.add('menu-up');   // 메모를 쓰는 동안에는 그대로
      menuY = y; return;
    }
    if (up ? d > 0 : d < 0) menuY = y;   // 가던 쪽으로 더 갔다
    else if (Math.abs(d) > 12) { page.classList.toggle('menu-up', !up); menuY = y; }
  }
  const hand = on => () => { byHand = on; };
  addEventListener('scroll', curtain, { passive: true });
  addEventListener('touchmove', hand(true), { passive: true });
  addEventListener('wheel', hand(true), { passive: true });
  addEventListener('keydown', e => { if (!e.target.matches('textarea, input, select')) byHand = true; });
  addEventListener('click', hand(false), true);
  addEventListener('hashchange', hand(false));
  addEventListener('touchstart', e => { onMenu = Boolean(menuBar()?.contains(e.target)); }, { passive: true });
  for (const end of ['touchend', 'touchcancel']) addEventListener(end, () => { onMenu = false; });
  view.addEventListener('focusin', e => { if (menuBar()?.contains(e.target) && e.target.matches(':focus-visible')) page.classList.remove('menu-up'); });
  // 주소창이 접히고 펴지거나 폰을 돌려 화면 크기가 바뀐 것은 손으로 올린 것이 아니다
  addEventListener('resize', () => { if (innerWidth !== pageW) { pageW = innerWidth; byHand = false; } menuY = pageY(); curtain(); });

  return {
    open,
    view: () => onBookScreen() ? shot() : {},
    state: () => state,
    /* 백업에서 합친 기록을 넣는다. 책 화면이면 다시 그린다 */
    setRecord(rec) { Object.assign(state, rec); saveState(); if (onBookScreen()) render(); },
    onChange(fn) { changed = fn; },
    setBackupLabel(fn) { backupLabel = fn; },
  };
})();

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
  const render = () => { document.getElementById('view').innerHTML = renderBookView(book); revealActive(); };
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
      const totalCh = book.chapters.length;
      const readCh = book.chapters.filter(c => state.readChapters[c.id]).length;
      const totalQ = (book.quizzes || []).length;
      const answeredQ = (book.quizzes || []).filter(q => state.quizAnswers[q.id] !== undefined).length;
      const correctQ = (book.quizzes || []).filter(q => state.quizAnswers[q.id] === q.answer).length;
      const totalM = (book.memoryQuotes || []).length;
      return { totalCh, readCh, totalQ, answeredQ, correctQ, totalM };
    }
    const chIds = book.chapterIds || [];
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
            <textarea id="chapter-note" class="field" aria-label="내 업무·관점에 적용할 질문 메모" data-note-ch="${ch.id}" rows="3"
              placeholder="내 생각이나 업무 적용 아이디어를 적어두면 이 브라우저에 자동 저장됩니다...">${esc(noteVal)}</textarea>
            <div style="font-size:var(--fs-xs);color:var(--text-soft);margin-top:4px;" id="note-status">${noteStatusHtml()}</div>
          </div>

          <div class="ch-nav">
            <button class="btn" ${chIdx === 0 ? 'disabled' : ''} data-select-ch="${chIdx > 0 ? book.chapters[chIdx - 1].id : ''}">◀ 이전 장</button>
            <button class="btn btn-primary" ${chIdx === book.chapters.length - 1 ? 'disabled' : ''} data-select-ch="${chIdx < book.chapters.length - 1 ? book.chapters[chIdx + 1].id : ''}">다음 장 ▶</button>
          </div>
        </section>
      </div>
    `;
  }

  function renderBookView() {
    const book = getBook(state.bookId);
    if (!book) return '<div class="card">도서 데이터가 없습니다.</div>';
    const wait = bookLoadingHtml(book);   // PC: 책 데이터 불러오는 중
    if (wait) return wait;

    const m = bookMetrics(book);
    const pct = m.totalCh ? Math.round((m.readCh / m.totalCh) * 100) : 0;

    const glossaryCnt = getBookGlossaryList(book).length;
    let tabBody = '';
    if (state.bookTab === 'overview') tabBody = renderBookOverview(book);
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
      <div class="subtabs scroll-x no-print">
        <button class="subtab ${state.bookTab === 'overview' ? 'active' : ''}" data-book-tab="overview">① 한눈에 보기</button>
        <button class="subtab ${state.bookTab === 'chapters' ? 'active' : ''}" data-book-tab="chapters">② 목차별 학습 (${m.readCh}/${m.totalCh})</button>
        <button class="subtab ${state.bookTab === 'quiz' ? 'active' : ''}" data-book-tab="quiz">③ 퀴즈 & 오답노트 (${m.correctQ}/${m.totalQ})</button>
        <button class="subtab ${state.bookTab === 'quotes' ? 'active' : ''}" data-book-tab="quotes">④ 기억 문장 보관함 (${m.totalM})</button>
        <button class="subtab ${state.bookTab === 'glossary' ? 'active' : ''}" data-book-tab="glossary">⑤ 주요 용어·영문 사전 (${glossaryCnt})</button>
      </div>


      <div class="tab-body">${tabBody}</div>
      </div>
    `;
  }

  /* 책 화면 단추 처리 — 처리했으면 true. PC·폰 모두 click 처리 맨 앞쪽에서 부른다 */
  function handleBookClick(t) {
    if (t.dataset.glossaryFilter) { uiSearch.glossaryFilter = t.dataset.glossaryFilter; render(); return true; }
    if (t.dataset.bookTab) { state.bookTab = t.dataset.bookTab; state.selectedConcept = null; saveState(); render(); backToStart('book-layout'); return true; }
    if (t.dataset.selectIdea) { state.selectedIdeaId = t.dataset.selectIdea; render(); return true; }
    if (t.dataset.selectCh) { state.chapterByBook[state.bookId] = t.dataset.selectCh; state.selectedConcept = null; saveState(); render(); backToStart('chapter-top'); return true; }
    if (t.dataset.jumpChapter) {
      state.bookTab = 'chapters'; state.chapterByBook[state.bookId] = t.dataset.jumpChapter; state.selectedConcept = null;
      saveState(); render(); window.scrollTo(0, 0); return true;
    }
    if (t.dataset.toggleRead) {
      const id = t.dataset.toggleRead; state.readChapters[id] = !state.readChapters[id];
      saveState(); render(); showToast(state.readChapters[id] ? '이 장을 읽음 완료로 표시했습니다 ✓' : '읽음 표시를 해제했습니다.'); return true;
    }
    if ('selectConcept' in t.dataset) {
      const cp = t.dataset.selectConcept;
      state.selectedConcept = state.selectedConcept === cp ? null : (cp || null); render(); return true;
    }
    if (t.dataset.quizId) { state.quizAnswers[t.dataset.quizId] = Number(t.dataset.optIdx); saveState(); render(); return true; }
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










  /* 책 화면을 연다. 다른 책으로 바뀌면 허브에서 책을 열 때처럼 선택 상태를 비운다 */
  function open(books, idx) {
    allBooks = books; bookIdx = idx; book = books[idx];
    if (state.bookId !== book.id) {
      state.bookId = book.id; state.bookTab = 'overview'; state.selectedIdeaId = null;
      state.selectedConcept = null; state.quoteTag = 'ALL'; state.flashIndex = 0; state.flashRevealed = false;
      saveState();
    }
    render();
  }

  const view = document.getElementById('view');
  view.addEventListener('click', e => {
    if (!onBookScreen()) return;
    const t = e.target.closest('button');
    if (!t) return;

    if (handleBookClick(t)) return;
  });
  view.addEventListener('change', e => {
    if (!onBookScreen()) return;
    if (e.target.id === 'book-switcher') location.hash = e.target.value;
  });
  view.addEventListener('input', e => {
    if (!onBookScreen()) return;
    if (e.target.id === 'glossary-search') {
      uiSearch.glossaryQ = e.target.value;
      updateGlossaryListPartial();
      return;
    }
    if (e.target.id === 'chapter-note') {
      state.notes[e.target.dataset.noteCh] = e.target.value;
      saveState();
      const st = document.getElementById('note-status');
      if (st) st.textContent = '✓ 방금 폰에 저장됨 · ' + backupLabel();
    }
  });

  return {
    open,
    state: () => state,
    /* 백업에서 합친 기록을 넣는다. 책 화면이면 다시 그린다 */
    setRecord(rec) { Object.assign(state, rec); saveState(); if (onBookScreen()) render(); },
    onChange(fn) { changed = fn; },
    setBackupLabel(fn) { backupLabel = fn; },
  };
})();

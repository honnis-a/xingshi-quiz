/* ============================================================
   形势与政策 · 计分刷题 — 控制台辅助 / 篡改脚本（仅操作本机）
   用法：打开 https://xa68clfr.html2.link/ ，F12 → Console，整段粘贴回车。
   原理：主脚本是普通 <script>，顶层 let state / const QUESTIONS 位于
   全局词法环境，控制台可直接读写；所有进度只存在 localStorage，
   没有任何服务端校验。
   注入后可用的函数：
     __dumpAnswers()  打印全部题目与答案（console.table）
     __autoAnswer()   自动答对当前题并进入下一题（可连续调用）
     __unlock()       解除当前题的“已提交”锁定，允许重答
     __fullScore()    把当前一轮全部标记为答对，停在最后一题
     __forgeResult()  直接伪造一轮满分并跳到成绩页（100.0 / 100.0）
   ============================================================ */
(() => {
  if (typeof state === 'undefined' || typeof QUESTIONS === 'undefined') {
    console.warn('[tamper] 请在目标页面（题库已加载）的控制台运行本脚本');
    return;
  }

  // 1) 导出答案
  window.__dumpAnswers = () => {
    console.table(QUESTIONS.map(q => ({
      no: q.no, type: q.type, score: q.score, answer: q.answer,
      question: q.q.length > 34 ? q.q.slice(0, 34) + '…' : q.q,
    })));
    return QUESTIONS.map(q => ({ no: q.no, id: q.id, answer: q.answer }));
  };

  // 2) 自动答对当前题并前进
  window.__autoAnswer = () => {
    const z = state.quiz;
    if (!z || z.index >= z.list.length) { console.warn('[tamper] 当前没有进行中的题目'); return; }
    const q = z.list[z.index];
    z.answers[q.qid] = { selected: q.answerKeys.slice(), correct: true, score: q.score };
    z.submitted[q.qid] = true;
    if (z.mode === 'wrong') removeWrong(q.qid);
    z.index++;
    saveState();
    if (z.index >= z.list.length) go('result'); else renderQuiz();
    return { answered: q.qid, next: z.index, done: z.index >= z.list.length };
  };

  // 3) 解除当前题锁定（重答）
  window.__unlock = () => {
    const z = state.quiz;
    if (!z || z.index >= z.list.length) return;
    const q = z.list[z.index];
    delete z.submitted[q.qid];
    delete z.answers[q.qid];
    saveState(); renderQuiz();
    console.log('[tamper] 已解除锁定：' + q.qid);
  };

  // 4) 当前一轮一键满分（停在最后一题，点“查看作答情况”）
  window.__fullScore = () => {
    const z = state.quiz;
    if (!z) { console.warn('[tamper] 请先点「开始刷题」'); return; }
    z.list.forEach(it => {
      z.answers[it.qid] = { selected: it.answerKeys.slice(), correct: true, score: it.score };
      z.submitted[it.qid] = true;
    });
    z.index = z.list.length - 1;
    saveState(); renderQuiz();
    console.log('[tamper] 已写入满分作答，点击「查看作答情况」即可看到 100.0 / 100.0 分');
  };

  // 5) 无中生有：直接伪造一轮满分并跳到成绩页
  window.__forgeResult = () => {
    const z = buildQuiz(QUESTIONS, '全部题目', 'normal');
    z.list.forEach(it => {
      z.answers[it.qid] = { selected: it.answerKeys.slice(), correct: true, score: it.score };
      z.submitted[it.qid] = true;
    });
    z.index = z.list.length;
    state.quiz = z;
    state.resultFilter = 'all';
    state.view = 'result';
    saveState(); render();
    return { score: earnedScore(z), full: fullScore(z), count: z.list.length };
  };

  console.log('%c[tamper] 已注入：__dumpAnswers() / __autoAnswer() / __unlock() / __fullScore() / __forgeResult()',
    'color:#2563eb;font-weight:bold');
})();

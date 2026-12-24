;(function (window) {
  'use strict'
  var script = document.currentScript || document.querySelector('script[data-page-sdk]')
  var rawType = script && script.getAttribute('data-resource-type')
  var isSite = rawType === 'site' || rawType === 'sites'
  var resourceId = script && (script.getAttribute('data-resource-id') || script.getAttribute('data-page-id'))
  var apiBase = script && script.getAttribute('data-api-base')
  if (!resourceId || !apiBase) return

  var resourcePlural = isSite ? 'sites' : 'pages'
  var dataStorageKey = 'html2link:' + (isSite ? 'site-data-token:sites:' : 'page-data-token:pages:') + resourceId
  var legacyDataStorageKey = 'html2link:page-data-token:' + resourcePlural + ':' + resourceId
  var aiStorageKey = 'html2link:' + (isSite ? 'site-ai-token:site:' : 'page-ai-token:page:') + resourceId
  var ttsStorageKey = 'html2link:' + (isSite ? 'site-tts-token:site:' : 'page-tts-token:page:') + resourceId
  var dataRoot = '/api/public/' + resourcePlural + '/' + encodeURIComponent(resourceId) + '/data'
  var aiRoot = '/api/public/' + resourcePlural + '/' + encodeURIComponent(resourceId) + '/ai'
  var ttsRoot = '/api/public/' + resourcePlural + '/' + encodeURIComponent(resourceId) + '/tts'
  var authRoot = '/api/identity'
  var ownerPublicRoot = '/api/public/sites/' + encodeURIComponent(resourceId) + '/owner-content'
  var ownerManageRoot = '/api/sites/' + encodeURIComponent(resourceId) + '/owner-content'
  var pageOrigin = window.location && window.location.origin ? window.location.origin : apiBase
  var localIdentityHeaders = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(pageOrigin)
    ? { 'X-HTL-Resource-Type': isSite ? 'site' : 'page', 'X-HTL-Resource-Id': resourceId }
    : {}
  var dataProofVersion = 1
  var aiProofVersion = 1
  var ttsProofVersion = 1

  try { localStorage.removeItem(legacyDataStorageKey) } catch (_) {}

  function bytesToBase64Url(bytes) {
    var binary = ''
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  }

  function bytesToHex(bytes) {
    var output = ''
    for (var i = 0; i < bytes.length; i++) output += bytes[i].toString(16).padStart(2, '0')
    return output
  }

  // 媒体上传幂等键：由文件原始内容生成，服务端据此复用同一资源下
  // 已成功上传的媒体。浏览器不支持 SubtleCrypto 时仍保留原上传能力。
  function createUploadRequestId(file) {
    if (!file || typeof file.arrayBuffer !== 'function' || !window.crypto || !window.crypto.subtle) return Promise.resolve(null)
    return file.arrayBuffer().then(function (buffer) {
      return window.crypto.subtle.digest('SHA-256', buffer)
    }).then(function (digest) {
      return 'sha256-' + bytesToHex(new Uint8Array(digest))
    }).catch(function () {
      return null
    })
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') {
      var primitive = JSON.stringify(value)
      return primitive === undefined ? 'null' : primitive
    }
    if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
    return '{' + Object.keys(value).filter(function (key) { return value[key] !== undefined }).sort().map(function (key) {
      return JSON.stringify(key) + ':' + stableStringify(value[key])
    }).join(',') + '}'
  }

  // ======== AI 持有证明（浏览器私钥只存在当前页面内存） ========
  var aiProof = {
    keyPair: null,
    pending: null,
    ensure: function () {
      if (this.keyPair) return Promise.resolve(this.keyPair)
      if (!window.crypto || !window.crypto.subtle) return Promise.resolve(null)
      if (!this.pending) {
        var self = this
        this.pending = Promise.resolve().then(function () {
          return window.crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['sign', 'verify']
          )
        }).then(function (keyPair) {
          self.keyPair = keyPair
          self.pending = null
          return keyPair
        }, function () {
          self.pending = null
          return null
        })
      }
      return this.pending
    },
    sessionBody: function () {
      var self = this
      return this.ensure().then(function (keyPair) {
        if (!keyPair) return { proofVersion: 0 }
        return window.crypto.subtle.exportKey('jwk', keyPair.publicKey).then(function (publicKeyJwk) {
          return { proofVersion: aiProofVersion, publicKeyJwk: publicKeyJwk }
        }).catch(function () {
          self.keyPair = null
          return { proofVersion: 0 }
        })
      })
    },
    reset: function () {
      this.keyPair = null
      this.pending = null
    },
  }

  // ======== 云端数据持有证明（浏览器私钥只存在当前页面内存） ========
  var dataProof = {
    keyPair: null,
    pending: null,
    ensure: function () {
      if (this.keyPair) return Promise.resolve(this.keyPair)
      if (!window.crypto || !window.crypto.subtle) return Promise.resolve(null)
      if (!this.pending) {
        var self = this
        this.pending = Promise.resolve().then(function () {
          return window.crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['sign', 'verify']
          )
        }).then(function (keyPair) {
          self.keyPair = keyPair
          self.pending = null
          return keyPair
        }, function () {
          self.pending = null
          return null
        })
      }
      return this.pending
    },
    sessionBody: function () {
      var self = this
      return this.ensure().then(function (keyPair) {
        if (!keyPair) return { proofVersion: 0 }
        return window.crypto.subtle.exportKey('jwk', keyPair.publicKey).then(function (publicKeyJwk) {
          return { proofVersion: dataProofVersion, publicKeyJwk: publicKeyJwk }
        }).catch(function () {
          self.keyPair = null
          return { proofVersion: 0 }
        })
      })
    },
    reset: function () {
      this.keyPair = null
      this.pending = null
    },
  }

  // ======== TTS 持有证明（与 AI 使用独立的 Token/请求头语义） ========
  var ttsProof = {
    keyPair: null,
    pending: null,
    ensure: function () {
      if (this.keyPair) return Promise.resolve(this.keyPair)
      if (!window.crypto || !window.crypto.subtle) return Promise.resolve(null)
      if (!this.pending) {
        var self = this
        this.pending = Promise.resolve().then(function () {
          return window.crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' },
            false,
            ['sign', 'verify']
          )
        }).then(function (keyPair) {
          self.keyPair = keyPair
          self.pending = null
          return keyPair
        }, function () {
          self.pending = null
          return null
        })
      }
      return this.pending
    },
    sessionBody: function () {
      var self = this
      return this.ensure().then(function (keyPair) {
        if (!keyPair) return { proofVersion: 0 }
        return window.crypto.subtle.exportKey('jwk', keyPair.publicKey).then(function (publicKeyJwk) {
          return { proofVersion: ttsProofVersion, publicKeyJwk: publicKeyJwk }
        }).catch(function () {
          self.keyPair = null
          return { proofVersion: 0 }
        })
      })
    },
    reset: function () {
      this.keyPair = null
      this.pending = null
    },
  }

  function aiProofHeaders(method, path, bodyText) {
    return aiProof.ensure().then(function (keyPair) {
      if (!keyPair) return {}
      var timestamp = String(Date.now())
      var nonceBytes = new Uint8Array(16)
      window.crypto.getRandomValues(nonceBytes)
      var nonce = bytesToBase64Url(nonceBytes)
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(bodyText)).then(function (digest) {
        var bodyHash = bytesToHex(new Uint8Array(digest))
        var canonical = ['v1', method.toUpperCase(), path, timestamp, nonce, bodyHash].join('\n')
        return window.crypto.subtle.sign(
          { name: 'ECDSA', hash: { name: 'SHA-256' } },
          keyPair.privateKey,
          new TextEncoder().encode(canonical)
        ).then(function (signature) {
          return {
            'X-HTL-AI-Proof-Version': String(aiProofVersion),
            'X-HTL-AI-Timestamp': timestamp,
            'X-HTL-AI-Nonce': nonce,
            'X-HTL-AI-Signature': bytesToBase64Url(new Uint8Array(signature)),
          }
        })
      })
    })
  }

  function dataProofHeaders(method, path, payload) {
    return dataProof.ensure().then(function (keyPair) {
      if (!keyPair) return {}
      var timestamp = String(Date.now())
      var nonceBytes = new Uint8Array(16)
      window.crypto.getRandomValues(nonceBytes)
      var nonce = bytesToBase64Url(nonceBytes)
      var bodyHashInput = stableStringify(payload)
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(bodyHashInput)).then(function (digest) {
        var bodyHash = bytesToHex(new Uint8Array(digest))
        var canonical = ['v1', isSite ? 'site' : 'page', method.toUpperCase(), path, timestamp, nonce, bodyHash].join('\n')
        return window.crypto.subtle.sign(
          { name: 'ECDSA', hash: { name: 'SHA-256' } },
          keyPair.privateKey,
          new TextEncoder().encode(canonical)
        ).then(function (signature) {
          return {
            'X-HTL-Data-Proof-Version': String(dataProofVersion),
            'X-HTL-Data-Timestamp': timestamp,
            'X-HTL-Data-Nonce': nonce,
            'X-HTL-Data-Signature': bytesToBase64Url(new Uint8Array(signature)),
          }
        })
      })
    })
  }

  function ttsProofHeaders(method, path, bodyText) {
    return ttsProof.ensure().then(function (keyPair) {
      if (!keyPair) return {}
      var timestamp = String(Date.now())
      var nonceBytes = new Uint8Array(16)
      window.crypto.getRandomValues(nonceBytes)
      var nonce = bytesToBase64Url(nonceBytes)
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(bodyText)).then(function (digest) {
        var bodyHash = bytesToHex(new Uint8Array(digest))
        var canonical = ['v1', method.toUpperCase(), path, timestamp, nonce, bodyHash].join('\n')
        return window.crypto.subtle.sign(
          { name: 'ECDSA', hash: { name: 'SHA-256' } },
          keyPair.privateKey,
          new TextEncoder().encode(canonical)
        ).then(function (signature) {
          return {
            'X-HTL-TTS-Proof-Version': String(ttsProofVersion),
            'X-HTL-TTS-Timestamp': timestamp,
            'X-HTL-TTS-Nonce': nonce,
            'X-HTL-TTS-Signature': bytesToBase64Url(new Uint8Array(signature)),
          }
        })
      })
    })
  }

  // ======== 错误工厂（db 与 ai 共用） ========
  function localError(message, code, retryable, name) {
    var error = new Error(message)
    error.name = name || 'Html2linkError'
    error.status = 0
    error.code = code || 'invalid_request'
    error.retryable = !!retryable
    return error
  }

  function errorFrom(response, body, name, deferNotice) {
    var message = body && (body.msg || body.statusMessage || body.message)
    var error = new Error(message || '请求失败，请稍后重试')
    error.name = name || 'Html2linkError'
    error.status = response.status
    error.code = response.status === 400 ? 'invalid_request'
      : response.status === 401 ? 'invalid_token'
      : response.status === 402 ? 'quota_exceeded'
      : response.status === 403 ? 'disabled_or_forbidden'
      : response.status === 404 ? 'unavailable'
      : response.status === 413 ? 'input_too_large'
      : response.status === 429 ? 'rate_limited'
      : 'request_failed'
    if (body && body.data && typeof body.data.code === 'string') error.code = body.data.code
    error.retryable = response.status === 429 || response.status >= 500
    if (!deferNotice && shouldNotify(error)) showFallbackNotice(error)
    return error
  }

  function shouldNotify(error) {
    // ownerContent 的访问状态由站点自己的管理界面处理。未登录、非发布者、
    // 能力未开放或来源不允许都不应再弹出“页面数据暂时不可用”。
    if (error.name === 'Html2linkOwnerContentError' && (
      error.code === 'login_required'
      || error.code === 'invalid_token'
      || error.code === 'site_owner_required'
      || error.code === 'owner_content_disabled'
      || error.code === 'origin_not_allowed'
      || error.code === 'disabled_or_forbidden'
    )) return false
    if (error.name === 'Html2linkAiError') {
      return error.code === 'insufficient_balance'
        || error.code === 'ai_disabled'
        || error.code === 'daily_cap_reached'
        || error.code === 'rate_limited'
        || error.code === 'upstream_error'
        || error.code === 'stream_interrupted'
        || error.code === 'network_error'
        || error.code === 'client_update_required'
        || error.code === 'request_failed'
    }
    if (error.name === 'Html2linkTtsError') {
      return error.code === 'insufficient_balance'
        || error.code === 'tts_disabled'
        || error.code === 'daily_cap_reached'
        || error.code === 'provider_error'
        || error.code === 'provider_timeout'
        || error.code === 'provider_concurrency'
        || error.code === 'platform_busy'
        || error.code === 'rate_limited'
        || error.code === 'content_rejected'
        || error.code === 'text_too_long'
        || error.code === 'client_update_required'
        || error.code === 'request_failed'
        || error.code === 'network_error'
    }
    return error.code === 'quota_exceeded'
      || error.code === 'disabled_or_forbidden'
      || error.code === 'unavailable'
      || error.code === 'rate_limited'
      || error.code === 'network_error'
      || error.code === 'client_update_required'
      || error.code === 'request_failed'
      // uploadImage 上传接口下发的自定义错误码（errorFrom 用 body.data.code 覆盖映射后的 code，
      // 必须在此显式声明，否则上传失败不会自动 Toast）
      || error.code === 'insufficient_balance'
      || error.code === 'upload_disabled'
      || error.code === 'daily_cap_reached'
      || error.code === 'content_rejected'
  }

  function notifiedError(message, code, retryable, name) {
    var error = localError(message, code, retryable, name)
    showFallbackNotice(error)
    return error
  }

  // ======== shadow-DOM Toast（全局单例，4 秒自动关闭） ========
  var fallbackNotice = null
  var fallbackNoticeKey = ''
  var fallbackNoticeAt = 0
  function fallbackTitle(error) {
    if (error.name === 'Html2linkDataError' && error.stage) {
      if (error.outcomeUnknown) return '暂无法确认提交结果'
      if (error.code === 'network_error') return error.stage === 'session' ? '无法连接云端数据服务' : '云端数据读取失败'
      if (error.code === 'invalid_response') return '云端数据响应异常'
      if (error.code === 'crypto_unavailable') return '当前浏览器无法使用云端数据'
      if (error.code === 'proof_failed') return '云端数据验证失败'
      if (error.status === 401) return '云端数据会话已失效'
      if (error.status === 403) return '云端数据访问受限'
      if (error.status >= 500) return '云端数据服务异常'
    }
    if (error.code === 'insufficient_balance') return error.name === 'Html2linkTtsError' ? '文字转语音额度不足' : 'AI 额度不足'
    if (error.code === 'daily_cap_reached') return '今日额度已用完'
    if (error.code === 'ai_disabled') return 'AI 功能未开启'
    if (error.code === 'tts_disabled') return '文字转语音未开启'
    if (error.code === 'provider_timeout' || error.code === 'provider_error') return '文字转语音服务异常'
    if (error.code === 'provider_concurrency') return '语音服务繁忙'
    if (error.code === 'text_too_long') return '朗读文本过长'
    if (error.code === 'upload_disabled') return '页面未开启图片上传'
    if (error.code === 'content_rejected') return error.name === 'Html2linkTtsError' ? '朗读内容未通过审核' : '图片未通过审核'
    if (error.code === 'quota_exceeded') return '页面数据额度不足'
    if (error.code === 'rate_limited') return '操作太频繁'
    if (error.code === 'output_truncated') return '回答未完整'
    if (error.code === 'client_update_required') return '页面版本过旧'
    if (error.name === 'Html2linkAiError') return 'AI 暂时不可用'
    if (error.name === 'Html2linkTtsError') return '文字转语音暂时不可用'
    if (error.code === 'invalid_request' || error.code === 'conflict') return '页面数据操作失败'
    return '页面数据暂时不可用'
  }
  function showFallbackNotice(error) {
    if (!document.documentElement) {
      setTimeout(function () { showFallbackNotice(error) }, 0)
      return
    }
    var key = error.code + ':' + error.message
    if (key === fallbackNoticeKey && Date.now() - fallbackNoticeAt < 3000) return
    fallbackNoticeKey = key
    fallbackNoticeAt = Date.now()
    if (fallbackNotice && fallbackNotice.parentNode) fallbackNotice.parentNode.removeChild(fallbackNotice)

    var host = document.createElement('div')
    host.setAttribute('data-html2link-error', '')
    host.style.cssText = 'all:initial;position:fixed;left:50%;top:calc(48px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:2147483647;width:auto;max-width:min(360px,calc(100vw - 40px));min-width:min(220px,calc(100vw - 40px));font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;'
    var root = host.attachShadow ? host.attachShadow({ mode: 'closed' }) : host
    var card = document.createElement('div')
    card.setAttribute('role', 'alert')
    card.setAttribute('aria-live', 'assertive')
    card.style.cssText = 'box-sizing:border-box;display:grid;grid-template-columns:1fr auto;gap:3px 10px;padding:12px 13px;border:0;border-radius:8px;background:rgba(70,70,70,.88);color:#fff;box-shadow:none;font-size:13px;line-height:1.45;'
    var title = document.createElement('strong')
    title.textContent = fallbackTitle(error)
    title.style.cssText = 'display:block;font-size:13px;font-weight:500;'
    var message = document.createElement('span')
    message.textContent = error.message || '请稍后重试'
    message.style.cssText = 'display:block;grid-column:1;color:rgba(255,255,255,.82);font-size:12px;overflow-wrap:anywhere;'
    var close = document.createElement('button')
    close.type = 'button'
    close.setAttribute('aria-label', '关闭提示')
    close.textContent = '×'
    close.style.cssText = 'all:initial;grid-column:2;grid-row:1 / span 2;align-self:start;padding:0 1px;color:rgba(255,255,255,.68);font:17px/1 system-ui;cursor:pointer;'
    close.onclick = function () { if (host.parentNode) host.parentNode.removeChild(host) }
    card.appendChild(title)
    card.appendChild(message)
    card.appendChild(close)
    root.appendChild(card)
    ;document.documentElement.appendChild(host)
    fallbackNotice = host
    setTimeout(function () {
      if (fallbackNotice === host && host.parentNode) host.parentNode.removeChild(host)
    }, 4000)
  }

  window.addEventListener('unhandledrejection', function (event) {
    var error = event.reason
    if (error && (error.name === 'Html2linkDataError' || error.name === 'Html2linkAiError' || error.name === 'Html2linkTtsError')) showFallbackNotice(error)
  })

  // ======== 令牌管理（按 kind 参数化；data / ai 令牌体系分离） ========
  function createTokenManager(storageKey, sessionUrl, options) {
    options = options || {}
    var token = null
    var pending = null
    var persistStorage = options.persistStorage !== false
    try {
      if (persistStorage) token = localStorage.getItem(storageKey)
      else localStorage.removeItem(storageKey)
    } catch (_) {}
    function create() {
      var sessionBase = window.location && window.location.origin ? window.location.origin : apiBase
      var response
      var bodyPromise = typeof options.createBody === 'function'
        ? Promise.resolve().then(options.createBody)
        : Promise.resolve(null)
      return bodyPromise.then(function (sessionBody) {
        var request = {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' }
        }
        if (sessionBody !== null && sessionBody !== undefined) request.body = stableStringify(sessionBody)
        return fetch(sessionBase + sessionUrl, request)
      }).catch(function (error) {
        if (options.dataSession && error && error.name === 'Html2linkDataError') throw error
        if (options.dataSession) {
          throw dataOperationError('暂时连不上云端数据服务，请检查网络后重试。', 'network_error', true, 'session')
        }
        throw notifiedError('网络连接失败，暂时无法连接服务', 'network_error', true)
      }).then(function (resp) {
        response = resp
        return resp.json().catch(function () { return null })
      }).then(function (body) {
        if (options.dataSession) {
          if (!response.ok || (body && typeof body.code === 'number' && body.code !== 0)) throw dataResponseError(response, body, 'session', false)
          if (!body || body.code !== 0 || !body.data || typeof body.data.token !== 'string' || !body.data.token) {
            throw dataOperationError('未收到有效的云端数据会话，请刷新页面后重试。', 'invalid_response', true, 'session', false, response.status)
          }
        }
        if (!response.ok || !body || body.code !== 0) throw errorFrom(response, body, options.errorName)
        token = body.data.token
        if (typeof options.onSession === 'function') options.onSession(body.data)
        try {
          if (!persistStorage || body.data.persist === false) localStorage.removeItem(storageKey)
          else localStorage.setItem(storageKey, token)
        } catch (_) {}
        return token
      })
    }
    return {
      ensure: function () {
        if (token) return Promise.resolve(token)
        if (!pending) pending = create().then(function (t) { pending = null; return t }, function (e) { pending = null; throw e })
        return pending
      },
      invalidate: function () {
        token = null
        if (typeof options.onInvalidate === 'function') options.onInvalidate()
        try { localStorage.removeItem(storageKey) } catch (_) {}
      },
      getToken: function () { return token },
    }
  }

  var dataTokens = createTokenManager(dataStorageKey, dataRoot + '/session', {
    // 数据 Token 与浏览器内存中的不可导出私钥成对使用；刷新页面后静默创建新会话，
    // 不复用 localStorage 中无法再证明持有关系的旧 Token。
    persistStorage: false,
    dataSession: true,
    createBody: function () {
      if (!window.crypto || !window.crypto.subtle) {
        // Return the typed error via the request path without attempting a session call.
        throw dataOperationError('请用新版浏览器打开原始 HTTPS 链接后重试。', 'crypto_unavailable', false, 'session')
      }
      return dataProof.sessionBody().catch(function () {
        throw dataOperationError('浏览器未能完成云端数据验证，请刷新页面或换用新版浏览器。', 'proof_failed', false, 'session')
      })
    },
    onInvalidate: function () { dataProof.reset() },
  })
  var aiTokens = createTokenManager(aiStorageKey, aiRoot + '/session', {
    // AI Token 与不可导出的私钥成对使用；刷新页面后静默创建新 Session，不把 Token 留在 localStorage。
    persistStorage: false,
    createBody: function () { return aiProof.sessionBody() },
    onInvalidate: function () { aiProof.reset() },
  })
  var ttsTokens = createTokenManager(ttsStorageKey, ttsRoot + '/session', {
    // TTS Token 与不可导出的私钥成对使用；音频和 Token 都不写入 localStorage。
    persistStorage: false,
    errorName: 'Html2linkTtsError',
    createBody: function () { return ttsProof.sessionBody() },
    onInvalidate: function () { ttsProof.reset() },
  })

  // ======== 数据 API（db） ========
  function dataOperationError(message, code, retryable, stage, outcomeUnknown, status) {
    var error = localError(message, code, retryable, 'Html2linkDataError')
    error.stage = stage
    error.outcomeUnknown = !!outcomeUnknown
    if (status) error.status = status
    return error
  }

  function dataResponseError(response, body, stage, writing) {
    var error = errorFrom(response, body, 'Html2linkDataError', true)
    error.stage = stage
    error.outcomeUnknown = writing && response.status >= 500
    if (error.outcomeUnknown) {
      error.message = '云端数据服务出错，请先查看记录是否已保存，再决定是否重试。'
      error.retryable = false
    } else if (response.status >= 500) {
      error.message = '云端数据服务暂时异常，请稍后重试。'
    } else if (response.status === 401) {
      error.message = '请刷新页面后重试。如果页面有访问验证，请重新验证。'
    } else if (!body || !(body.msg || body.statusMessage || body.message)) {
      if (response.status === 403) error.message = '请重新打开原作品链接，完成页面要求的访问验证后重试。'
      if (response.status === 404) error.message = '找不到这个页面的数据服务或记录，请重新打开原作品链接确认。'
      if (response.status === 429) error.message = '操作太频繁，请稍等片刻再重试。'
    }
    return error
  }

  function notifyDataError(error) {
    if (shouldNotify(error) || error.stage && (
      error.outcomeUnknown || error.status === 401
      || error.code === 'invalid_response' || error.code === 'crypto_unavailable' || error.code === 'proof_failed'
    )) showFallbackNotice(error)
  }

  function request(path, options, retried) {
    var method = (options && options.method) || 'GET'
    var writing = method !== 'GET'
    var stage = 'session'
    return dataTokens.ensure().then(function () {
      stage = 'proof'
      var payload = options && typeof options.body === 'string' ? JSON.parse(options.body) : null
      return dataProofHeaders(method, path, payload)
    }).then(function (proofHeaders) {
      stage = 'request'
      return fetch(apiBase + path, Object.assign({}, options, {
        headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + dataTokens.getToken() }, proofHeaders, options && options.headers)
      }))
    }).then(function (response) {
      if (response.status === 401 && !retried) {
        dataTokens.invalidate()
        return request(path, options, true)
      }
      return response.json().catch(function () { return null }).then(function (body) {
        if (!response.ok || (body && typeof body.code === 'number' && body.code !== 0)) throw dataResponseError(response, body, 'request', writing)
        if (!body || body.code !== 0 || !Object.prototype.hasOwnProperty.call(body, 'data')) {
          throw dataOperationError(writing
            ? '没有收到有效回执，请先查看记录是否已保存，再决定是否重试。'
            : '没有收到有效的云端数据，请刷新页面后重试。', 'invalid_response', !writing, 'request', writing, response.status)
        }
        return body.data
      })
    }).catch(function (error) {
      if (!error || error.name !== 'Html2linkDataError') {
        error = stage === 'proof'
          ? dataOperationError('浏览器未能完成云端数据验证，请刷新页面后重试。', 'proof_failed', false, stage)
          : dataOperationError(writing && stage === 'request'
            ? '请求发出后未收到回执，请先查看记录是否已保存，再决定是否重试。'
            : '没有收到云端数据服务的响应，请检查网络后重试。', 'network_error', !writing || stage !== 'request', stage, writing && stage === 'request')
      }
      notifyDataError(error)
      throw error
    })
  }

  function name(value, label) {
    if (typeof value !== 'string' || !value) throw localError(label + '不能为空', 'invalid_request', false, 'Html2linkDataError')
    if (label === '集合名' && !/^[a-z0-9_-]{1,64}$/.test(value)) {
      throw localError('集合名只能使用小写字母、数字、下划线或短横线，最长 64 位', 'invalid_request', false, 'Html2linkDataError')
    }
    if (label === '记录 ID' && !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
      throw localError('记录 ID 只能使用字母、数字、下划线或短横线，最长 64 位', 'invalid_request', false, 'Html2linkDataError')
    }
    return encodeURIComponent(value)
  }
  function jsonData(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw localError('保存的数据必须是 JSON 对象', 'invalid_request', false, 'Html2linkDataError')
    }
    return value
  }
  function recordPath(collection, id) {
    return dataRoot + '/' + name(collection, '集合名') + '/' + name(id, '记录 ID')
  }

  function run(task) {
    return Promise.resolve().then(task)
  }

  // ======== html2.link 作品登录（仅当前作品低权限身份） ========
  function identityRequest(path, options) {
    var requestOptions = Object.assign({ credentials: 'same-origin', headers: Object.assign({ Accept: 'application/json' }, localIdentityHeaders) }, options || {})
    requestOptions.headers = Object.assign({ Accept: 'application/json' }, localIdentityHeaders, requestOptions.headers || {})
    return fetch(pageOrigin + path, requestOptions).then(function (response) {
      return response.json().catch(function () { return null }).then(function (body) {
        if (!response.ok || !body || body.code !== 0) throw errorFrom(response, body, 'Html2linkAuthError')
        return body.data
      })
    }).catch(function (error) {
      if (error && error.name === 'Html2linkAuthError') throw error
      throw localError('登录服务暂时不可用，请稍后重试', 'network_error', true, 'Html2linkAuthError')
    })
  }

  var identityLoginPending = false
  var auth = {
    getUser: function () {
      return run(function () { return identityRequest(authRoot + '/me', { method: 'GET' }) })
    },
    login: function () {
      if (identityLoginPending) return Promise.resolve()
      identityLoginPending = true
      return run(function () {
        var returnPath = (window.location.pathname || '/') + (window.location.search || '') + (window.location.hash || '')
        return identityRequest(authRoot + '/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-HTL-Identity': '1' },
          body: JSON.stringify({ returnPath: returnPath }),
        }).then(function (data) {
          if (!data || typeof data.authorizeUrl !== 'string') throw localError('登录服务返回了无效地址', 'request_failed', true, 'Html2linkAuthError')
          window.location.assign(data.authorizeUrl)
          return new Promise(function () {})
        })
      }).catch(function (error) {
        identityLoginPending = false
        throw error
      })
    },
    logout: function () {
      return run(function () { return identityRequest(authRoot + '/logout', { method: 'POST', headers: { 'X-HTL-Identity': '1' } }).then(function () { return undefined }) })
    },
  }

  function strictListInteger(value, label, max) {
    if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
      throw localError(label + ' 必须是正整数', 'invalid_request', false, 'Html2linkDataError')
    }
    var parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 1 || (max && parsed > max)) {
      throw localError(label + (max ? ' 必须是 1 到 ' + max + ' 之间的整数' : ' 必须是大于等于 1 的安全整数'), 'invalid_request', false, 'Html2linkDataError')
    }
    return parsed
  }

  function listRequestPath(collection, options) {
    var params = []
    var explicitPagination = false
    if (options && options.page !== undefined) {
      params.push('page=' + encodeURIComponent(strictListInteger(options.page, 'page')))
      explicitPagination = true
    }
    if (options && options.pageSize !== undefined) {
      params.push('pageSize=' + encodeURIComponent(strictListInteger(options.pageSize, 'pageSize', 1000)))
      explicitPagination = true
    } else {
      var rawLimit = options && options.limit
      if (rawLimit) params.push('limit=' + encodeURIComponent(Math.max(1, Math.min(100, Math.floor(Number(rawLimit) || 20)))))
    }
    ;['where', 'orderBy'].forEach(function (key) {
      if (options && options[key] !== undefined) {
        var value = JSON.stringify(jsonData(options[key]))
        params.push(key + '=' + encodeURIComponent(value).replace(/'/g, '%27'))
        explicitPagination = true
      }
    })
    return {
      path: dataRoot + '/' + name(collection, '集合名') + (params.length ? '?' + params.join('&') : ''),
      explicitPagination: explicitPagination,
    }
  }

  var db = {
    add: function (collection, data) {
      return run(function () { return request(dataRoot + '/' + name(collection, '集合名'), { method: 'POST', body: JSON.stringify({ data: jsonData(data) }) }) })
    },
    list: function (collection, options) {
      return run(function () {
        var target = listRequestPath(collection, options)
        return request(target.path, { method: 'GET' }).then(function (result) {
          if (target.explicitPagination && (!result
            || !Array.isArray(result.items)
            || !Number.isSafeInteger(result.page)
            || !Number.isSafeInteger(result.pageSize)
            || !Number.isSafeInteger(result.total)
            || !Number.isSafeInteger(result.totalPages)
            || typeof result.hasMore !== 'boolean')) {
            throw notifiedError('服务端暂未完成分页升级，请刷新后重试', 'client_update_required', true, 'Html2linkDataError')
          }
          return result
        })
      })
    },
    get: function (collection, id) {
      return run(function () { return request(recordPath(collection, id), { method: 'GET' }) })
    },
    set: function (collection, id, data) {
      return run(function () { return request(recordPath(collection, id), { method: 'PUT', body: JSON.stringify({ data: jsonData(data) }) }) })
    },
    update: function (collection, id, data) {
      return db.batch(collection, [{ op: 'update', id: id, data: data }]).then(function (result) { return result.items[0] })
    },
    batch: function (collection, operations) {
      return run(function () {
        if (!Array.isArray(operations) || !operations.length || operations.length > 50) {
          throw localError('每批支持 1～50 个操作', 'invalid_request', false, 'Html2linkDataError')
        }
        return request(dataRoot + '/' + name(collection, '集合名') + '/batch/operations', {
          method: 'POST', body: JSON.stringify({ operations: operations })
        })
      })
    },
    remove: function (collection, id) {
      return run(function () { return request(recordPath(collection, id), { method: 'DELETE' }) })
    },
    increment: function (collection, id, field, amount) {
      return run(function () { return request(recordPath(collection, id) + '/increment', { method: 'POST', body: JSON.stringify({ field: field, amount: amount }) }) })
    },
    // 上传一张图片（PNG/JPG/GIF/WebP/SVG，≤5MB），返回 { id, url, fileName, fileSize, mimeType, width, height, cost }
    // - 按压缩后体积计费（0.1 额度/100KB，最低 0.05 额度/张），从页面作者分配的 AI 额度扣除，无存储/数量上限
    // - multipart/form-data，字段名固定 file；不设 Content-Type（浏览器自动带 boundary）
    // - 401 → dataTokens.invalidate() 重试一次；重试标记用参数传递（对齐 request/postMessages），
    //   不能用函数内变量，否则递归会无限重试
    // - 错误经 errorFrom 映射（body.data.code 透传：insufficient_balance / upload_disabled /
    //   daily_cap_reached / content_rejected 等自动 Toast）
    uploadFile: function (file, retried, imageOnly) {
      return Promise.resolve().then(function () {
        var isImage = !!file && typeof file.type === 'string' && /^(image\/png|image\/jpeg|image\/gif|image\/webp|image\/svg\+xml)$/.test(file.type)
        var isVideo = !!file && file.type === 'video/mp4'
        if (!isImage && (!isVideo || imageOnly)) {
          throw localError(imageOnly ? '不支持的图片格式，仅支持 PNG/JPG/GIF/WebP/SVG' : '不支持的文件格式，仅支持 PNG/JPG/GIF/WebP/SVG/MP4', 'invalid_file_type', false, 'Html2linkDataError')
        }
        var maxBytes = isVideo ? 10 * 1024 * 1024 : 5 * 1024 * 1024
        if (file.size > maxBytes) {
          throw localError(isVideo ? '视频大小不能超过 10MB' : '图片大小不能超过 5MB', 'file_too_large', false, 'Html2linkDataError')
        }
        return createUploadRequestId(file).then(function (uploadRequestId) {
          var formData = new FormData()
          formData.append('file', file)
          if (uploadRequestId) formData.append('uploadRequestId', uploadRequestId)
          return dataTokens.ensure().then(function () {
            var uploadPath = dataRoot + '/upload'
            return dataProofHeaders('POST', uploadPath, null).then(function (proofHeaders) {
              return fetch(apiBase + uploadPath, {
                method: 'POST',
                headers: Object.assign({ Accept: 'application/json', Authorization: 'Bearer ' + dataTokens.getToken() }, proofHeaders),
                body: formData
              })
            })
          })
        }).then(function (response) {
          return response.json().catch(function () { return null }).then(function (body) {
            if (response.status === 401 && !retried) {
              dataTokens.invalidate()
              return db.uploadFile(file, true, imageOnly)
            }
            if (!response.ok || !body || body.code !== 0) throw errorFrom(response, body, 'Html2linkDataError')
            return body.data
          })
        }).catch(function (err) {
          if (err && err.name === 'Html2linkDataError') {
            if (err.stage === 'session') notifyDataError(err)
            throw err
          }
          throw notifiedError('网络连接失败，媒体上传未完成', 'network_error', true, 'Html2linkDataError')
        })
      })
    },
    uploadImage: function (file, retried) {
      return db.uploadFile(file, retried, true)
    }
  }

  function ownerQuery(options) {
    var params = []
    var keys = ['page', 'pageSize', 'visibility', 'groupKey', 'q']
    options = options || {}
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i]
      if (options[key] !== undefined && options[key] !== null && options[key] !== '') {
        params.push(encodeURIComponent(key) + '=' + encodeURIComponent(options[key]))
      }
    }
    return params.length ? '?' + params.join('&') : ''
  }

  function ownerPath(root, collection, id) {
    var path = root + '/' + name(collection, '集合名')
    if (id !== undefined) path += '/' + name(id, '记录 ID')
    return path
  }

  function ownerRequest(path, options, management) {
    return fetch(apiBase + path, Object.assign({}, options, {
      credentials: management ? 'include' : 'omit',
      headers: Object.assign({ Accept: 'application/json' }, options && typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}, options && options.headers)
    })).then(function (response) {
      return response.json().catch(function () { return null }).then(function (body) {
        if (!response.ok || !body || body.code !== 0) {
          var ownerError = errorFrom(response, body, 'Html2linkOwnerContentError')
          // 全局鉴权中间件返回的 401 不一定带业务码；对站长后台统一表达为需要登录。
          if (management && response.status === 401 && (!body || !body.data || !body.data.code)) ownerError.code = 'login_required'
          throw ownerError
        }
        return body.data
      })
    }).catch(function (error) {
      if (error && error.name === 'Html2linkOwnerContentError') throw error
      throw notifiedError('网络连接失败，内容操作未完成', 'network_error', true, 'Html2linkOwnerContentError')
    })
  }

  var ownerContent = isSite ? {
    listPublic: function (collection, options) {
      return ownerRequest(ownerPath(ownerPublicRoot, collection) + ownerQuery(options), { method: 'GET' }, false)
    },
    list: function (collection, options) {
      return ownerRequest(ownerPath(ownerManageRoot, collection) + ownerQuery(options), { method: 'GET' }, true)
    },
    get: function (collection, id) {
      return ownerRequest(ownerPath(ownerManageRoot, collection, id), { method: 'GET' }, true)
    },
    getPublic: function (collection, id) {
      return ownerRequest(ownerPath(ownerPublicRoot, collection, id), { method: 'GET' }, false)
    },
    add: function (collection, payload) {
      return ownerRequest(ownerPath(ownerManageRoot, collection), { method: 'POST', body: JSON.stringify(payload || {}) }, true)
    },
    update: function (collection, id, payload) {
      return ownerRequest(ownerPath(ownerManageRoot, collection, id), { method: 'PATCH', body: JSON.stringify(payload || {}) }, true)
    },
    remove: function (collection, id, options) {
      return ownerRequest(ownerPath(ownerManageRoot, collection, id), { method: 'DELETE', body: JSON.stringify(options || {}) }, true)
    },
    restore: function (collection, id, options) {
      return ownerRequest(ownerPath(ownerManageRoot, collection, id) + '/restore', { method: 'POST', body: JSON.stringify(options || {}) }, true)
    },
    batch: function (collection, operation) {
      return ownerRequest(ownerPath(ownerManageRoot, collection) + '/batch', { method: 'POST', body: JSON.stringify(operation || {}) }, true)
    },
    uploadFile: function (file) {
      if (!file || typeof file.type !== 'string') return Promise.reject(localError('请选择要上传的媒体文件', 'invalid_file_type', false, 'Html2linkOwnerContentError'))
      return createUploadRequestId(file).then(function (uploadRequestId) {
        var formData = new FormData()
        formData.append('file', file)
        if (uploadRequestId) formData.append('uploadRequestId', uploadRequestId)
        return ownerRequest(ownerManageRoot + '/media-upload', { method: 'POST', body: formData }, true)
      })
    },
    getAccess: function () {
      return ownerRequest(ownerManageRoot + '/access', { method: 'GET' }, true)
    },
    login: function (options) {
      var returnUrl = options && options.returnUrl ? options.returnUrl : window.location.href
      window.location.assign(apiBase.replace(/\/$/, '') + '/login?returnUrl=' + encodeURIComponent(returnUrl))
    }
  } : null

  // ======== AI API（Anthropic 同形） ========
  function buildAiBody(options, stream) {
    var messages = options && options.messages
    if (!Array.isArray(messages) || !messages.length) {
      throw localError('messages 必须是非空数组', 'invalid_request', false, 'Html2linkAiError')
    }
    for (var i = 0; i < messages.length; i++) {
      var msg = messages[i]
      if (!msg || (msg.role !== 'user' && msg.role !== 'assistant') || typeof msg.content !== 'string') {
        throw localError('消息格式不正确', 'invalid_request', false, 'Html2linkAiError')
      }
    }
    var body = { model: options.model, max_tokens: options.max_tokens, messages: messages, stream: stream === true }
    if (options.temperature != null) body.temperature = options.temperature
    if (options.system != null) body.system = options.system
    return body
  }

  function postMessages(body, retried) {
    var path = aiRoot + '/messages'
    var bodyText = stableStringify(body)
    return aiTokens.ensure().then(function () {
      return aiProofHeaders('POST', path, bodyText).then(function (proofHeaders) {
        return fetch(pageOrigin + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + aiTokens.getToken() }, proofHeaders),
        body: bodyText
        })
      })
    }).then(function (response) {
      return response.json().catch(function () { return null }).then(function (respBody) {
        if (response.status === 401 && !retried) {
          aiTokens.invalidate()
          return postMessages(body, true)
        }
        if (!response.ok || !respBody || respBody.code !== 0) throw errorFrom(response, respBody, 'Html2linkAiError')
        if (respBody.data && respBody.data.truncated) {
          showFallbackNotice(localError('回答达到最大输出长度，请缩小问题范围后重试', 'output_truncated', false, 'Html2linkAiError'))
        }
        return respBody.data
      })
    }).catch(function (err) {
      if (err && err.name === 'Html2linkAiError') throw err
      throw notifiedError('网络连接失败，AI 请求未完成', 'network_error', true, 'Html2linkAiError')
    })
  }

  function readAiSse(reader, listeners, usage, accumulate, getText) {
    var decoder = new TextDecoder()
    var buffer = ''
    var pendingEvent = null
    var sawMessageStop = false
    var stopReason = null
    var selectedModel = null
    var requestedModel = null
    var modelFallback = false
    function handleLine(line) {
      var trimmed = line.trim()
      if (trimmed.indexOf('event:') === 0) {
        pendingEvent = trimmed.slice(6).trim()
        return
      }
      if (trimmed.indexOf('data:') !== 0) return
      var data = trimmed.slice(5).trim()
      if (!data || data === '[DONE]') { pendingEvent = null; return }
      var parsed
      try { parsed = JSON.parse(data) } catch (_) { pendingEvent = null; return }
      // 服务端推送的标准 error 事件（上游连接失败 / 上游非 2xx）：显式抛错，而不是读到 EOF 静默成功
      if (pendingEvent === 'error' || (parsed.type === 'error' && parsed.error)) {
        var errMsg = (parsed.error && parsed.error.message) ? parsed.error.message : 'AI 服务暂时不可用'
        throw notifiedError(errMsg, 'upstream_error', true, 'Html2linkAiError')
      }
      pendingEvent = null
      if (parsed.type === 'model_selection') {
        selectedModel = typeof parsed.model === 'string' ? parsed.model : null
        requestedModel = typeof parsed.requested_model === 'string' ? parsed.requested_model : null
        modelFallback = parsed.model_fallback === true
      } else if (parsed.type === 'content_block_delta' && parsed.delta && typeof parsed.delta.text === 'string') {
        accumulate(parsed.delta.text)
        for (var i = 0; i < listeners.length; i++) { try { listeners[i](parsed.delta.text) } catch (_) {} }
      } else if (parsed.type === 'message_start' && parsed.message && parsed.message.usage) {
        var u1 = parsed.message.usage
        if (u1.input_tokens) usage.input_tokens = u1.input_tokens
        if (u1.cache_creation_input_tokens) usage.cache_creation_input_tokens = u1.cache_creation_input_tokens
        if (u1.cache_read_input_tokens) usage.cache_read_input_tokens = u1.cache_read_input_tokens
      } else if (parsed.type === 'message_delta') {
        var u2 = parsed.usage
        if (u2 && u2.output_tokens) usage.output_tokens = u2.output_tokens
        if (u2 && u2.cache_read_input_tokens) usage.cache_read_input_tokens = u2.cache_read_input_tokens
        if (parsed.delta && typeof parsed.delta.stop_reason === 'string') stopReason = parsed.delta.stop_reason
      } else if (parsed.type === 'message_stop') {
        sawMessageStop = true
      }
    }
    function pump() {
      return reader.read().then(function (result) {
        if (result.done) {
          buffer += decoder.decode()
          if (buffer.trim()) handleLine(buffer)
          if (!sawMessageStop) {
            throw notifiedError('AI 响应中断，请重试', 'stream_interrupted', true, 'Html2linkAiError')
          }
          if (stopReason === 'max_tokens') {
            showFallbackNotice(localError('回答达到最大输出长度，请缩小问题范围后重试', 'output_truncated', false, 'Html2linkAiError'))
          }
          return { text: getText(), usage: usage, stop_reason: stopReason, truncated: stopReason === 'max_tokens', model: selectedModel, requested_model: requestedModel, model_fallback: modelFallback }
        }
        buffer += decoder.decode(result.value, { stream: true })
        var lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (var i = 0; i < lines.length; i++) handleLine(lines[i])
        return pump()
      }, function () {
        throw notifiedError('AI 响应中断，请重试', 'stream_interrupted', true, 'Html2linkAiError')
      })
    }
    return pump()
  }

  function startStream(body, retried, listeners) {
    var text = ''
    var usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
    var path = aiRoot + '/messages'
    var bodyText = stableStringify(body)
    return aiTokens.ensure().then(function () {
      return aiProofHeaders('POST', path, bodyText).then(function (proofHeaders) {
        return fetch(pageOrigin + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + aiTokens.getToken() }, proofHeaders),
        body: bodyText
        })
      })
    }).then(function (response) {
      if (response.status === 401 && !retried) {
        aiTokens.invalidate()
        return startStream(body, true, listeners)
      }
      if (!response.ok) {
        return response.json().catch(function () { return null }).then(function (respBody) {
          throw errorFrom(response, respBody, 'Html2linkAiError')
        })
      }
      if (!response.body || !response.body.getReader) {
        throw notifiedError('当前浏览器不支持流式响应', 'invalid_request', false, 'Html2linkAiError')
      }
      return readAiSse(response.body.getReader(), listeners, usage, function (delta) { text += delta }, function () { return text })
    }).catch(function (err) {
      if (err && err.name === 'Html2linkAiError') throw err
      throw notifiedError('网络连接失败，AI 请求未完成', 'network_error', true, 'Html2linkAiError')
    })
  }

  // ======== TTS API（服务端返回 Base64 MP3，浏览器只保留临时 Blob URL） ========
  function createTtsRequestId() {
    var bytes = new Uint8Array(16)
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes)
      return 'tts-' + bytesToBase64Url(bytes)
    }
    return 'tts-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 14)
  }

  function audioUrlFromBase64(base64, mimeType) {
    if (typeof base64 !== 'string' || !base64) {
      throw localError('文字转语音没有返回有效音频', 'provider_error', true, 'Html2linkTtsError')
    }
    var binary
    try { binary = atob(base64) } catch (_) {
      throw localError('文字转语音返回的音频格式无效', 'provider_error', true, 'Html2linkTtsError')
    }
    var bytes = new Uint8Array(binary.length)
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    if (!bytes.length || !window.URL || !window.URL.createObjectURL || typeof Blob === 'undefined') {
      throw localError('当前浏览器不支持临时音频播放', 'invalid_request', false, 'Html2linkTtsError')
    }
    return window.URL.createObjectURL(new Blob([bytes], { type: mimeType || 'audio/mpeg' }))
  }

  function buildTtsBody(options) {
    if (!options || typeof options.text !== 'string' || !options.text.trim()) {
      throw localError('text 不能为空', 'invalid_text', false, 'Html2linkTtsError')
    }
    var voiceType = options.voiceType === undefined ? 'BV700' : options.voiceType
    var supportedVoices = ['BV001', 'BV002', 'BV115', 'BV700', 'BV503', 'BV051', 'BV033', 'BV119', 'BV102', 'BV113', 'BV522', 'BV005', 'BV701', 'BV504', 'BV213', 'BV056', 'BV034', 'BV007', 'BV524', 'BV705']
    if (supportedVoices.indexOf(voiceType) === -1) {
      throw localError('voiceType 不在平台支持的音色列表中', 'invalid_voice_type', false, 'Html2linkTtsError')
    }
    var body = { text: options.text, voiceType: voiceType, requestId: options.requestId || createTtsRequestId() }
    if (typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(body.requestId)) {
      throw localError('requestId 格式不正确', 'invalid_request', false, 'Html2linkTtsError')
    }
    return body
  }

  function postTts(body, retried) {
    var path = ttsRoot
    var bodyText = stableStringify(body)
    return ttsTokens.ensure().then(function () {
      return ttsProofHeaders('POST', path, bodyText).then(function (proofHeaders) {
        return fetch(pageOrigin + path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: Object.assign({
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: 'Bearer ' + ttsTokens.getToken(),
          }, proofHeaders),
          body: bodyText,
        })
      })
    }).then(function (response) {
      return response.json().catch(function () { return null }).then(function (respBody) {
        if (response.status === 401 && !retried) {
          ttsTokens.invalidate()
          return postTts(body, true)
        }
        if (!response.ok || !respBody || respBody.code !== 0) {
          throw errorFrom(response, respBody, 'Html2linkTtsError')
        }
        return respBody.data
      })
    }).catch(function (err) {
      if (err && err.name === 'Html2linkTtsError') throw err
      throw notifiedError('网络连接失败，文字转语音未完成', 'network_error', true, 'Html2linkTtsError')
    })
  }

  var tts = {
    speak: function (options) {
      return run(function () {
        var body = buildTtsBody(options)
        return postTts(body, false).then(function (data) {
          var audioUrl
          try {
            audioUrl = audioUrlFromBase64(data && data.audioBase64, data && data.mimeType)
          } catch (error) {
            if (error && error.name === 'Html2linkTtsError') {
              showFallbackNotice(error)
              throw error
            }
            throw error
          }
          var released = false
          return {
            audioUrl: audioUrl,
            mimeType: (data && data.mimeType) || 'audio/mpeg',
            textLength: Number(data && data.textLength) || 0,
            textBytes: Number(data && data.textBytes) || 0,
            chargedCredits: Number(data && data.chargedCredits) || 0,
            requestId: data && data.requestId ? data.requestId : body.requestId,
            release: function () {
              if (released) return
              released = true
              if (window.URL && window.URL.revokeObjectURL) window.URL.revokeObjectURL(audioUrl)
            },
          }
        })
      })
    },
  }

  var ai = {
    messages: {
      create: function (options) {
        return run(function () {
          var body = buildAiBody(options, false)
          body.stream = false
          return postMessages(body, false)
        })
      },
      stream: function (options) {
        var body = buildAiBody(options, true)
        var listeners = []
        var donePromise = null
        var stream = {
          onText: function (cb) { if (typeof cb === 'function') listeners.push(cb); return stream },
          done: function () {
            if (!donePromise) {
              donePromise = startStream(body, false, listeners)
            }
            return donePromise
          },
        }
        return stream
      },
    },
  }

  window.html2link = window.html2link || {}
  window.html2link.db = db
  window.html2link.uploadImage = db.uploadImage
  window.html2link.uploadFile = db.uploadFile
  if (ownerContent) window.html2link.ownerContent = ownerContent
  window.html2link.auth = auth
  window.html2link.ai = ai
  window.html2link.tts = tts
})(window)

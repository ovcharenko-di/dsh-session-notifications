// Браузерная часть бандла: системные уведомления Chrome об остановке сессии.
// Пишется вручную в формате бандла dsh (window.__ModuleLoader__.load), без сборки:
// общая таблица модулей не нужна — react и клиентские пакеты dsh не требуются.
//
// Наблюдение ведётся за сервисом sessions: его список (ctx.sessions.list) отдаёт
// по каждой сессии поле running, а его переход true → false и есть «сессия
// остановилась» — ход агента закончился и ждёт автора. Отдельного события
// «остановилась» в клиенте нет, поэтому храним предыдущее состояние по каждой
// сессии и сравниваем снимки.
//
// Почему не слот: уведомление — не виджет в разметке, а побочное действие на
// смену статуса; сервис sessions доступен и без регистрации в слоте, поэтому
// ни панель, ни оверлей здесь не нужны.
window.__ModuleLoader__.load({
  id: 'dsh-session-notifications',
  factory: () => {
    const module = { exports: {} }
    const exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const NS = 'session-notifications'

    const EN = {
      'notification.title': 'Session stopped',
      'notification.body': '{title}',
    }
    const RU = {
      'notification.title': 'Сессия остановилась',
      'notification.body': '{title}',
    }

    /**
     * Показать одно системное уведомление об остановке.
     * Разрешение проверяется в момент показа: автор может отозвать его в
     * настройках Chrome уже после запуска страницы.
     */
    function notifyStop(t, row) {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      const title = t('notification.title')
      const body = t('notification.body', { title: row.displayTitle })
      try {
        // tag — по сессии: повторная остановка той же сессии заменяет прошлое
        // уведомление, а не копит стопку.
        const notification = new Notification(title, { body, tag: 'dsh-session-' + row.id })
        notification.onclick = () => {
          // Клик по уведомлению возвращает автора к свёрнутому окну dsh.
          try {
            window.focus()
          } catch { /* окно могло быть уже закрыто */ }
          notification.close()
        }
      } catch (error) {
        console.warn('[session-notifications] не удалось показать уведомление:', error)
      }
    }

    /**
     * Следить за списком сессий и уведомлять о переходе running true → false.
     * Первый снимок только запоминает состояние: сессия, уже работавшая к
     * моменту загрузки страницы, не должна дать уведомление задним числом.
     * Возвращает функцию снятия подписки.
     */
    function watchSessions(ctx, t) {
      const running = new Map()
      const list = ctx.sessions.list
      const sync = () => {
        const snapshot = list.getSnapshot()
        const seen = new Set()
        for (const id of Object.keys(snapshot.byId)) {
          const row = snapshot.byId[id]
          seen.add(id)
          const previous = running.get(id)
          running.set(id, row.running)
          // origin 'subagent' — служебные сессии подагентов: автор их не ведёт,
          // и их остановки дали бы поток уведомлений на каждый шаг основного хода.
          if (previous === true && row.running === false && row.origin !== 'subagent') notifyStop(t, row)
        }
        for (const id of running.keys()) {
          if (!seen.has(id)) running.delete(id)
        }
      }
      return list.subscribe(sync)
    }

    /**
     * Запросить разрешение на уведомления при загрузке страницы.
     * Chrome показывает запрос без действия автора не всегда: если запрос
     * остался без ответа (permission = 'default'), повторяем его один раз на
     * первое действие — клик или клавишу. Отказ ('denied') не переспрашиваем:
     * повторный запрос Chrome всё равно игнорирует.
     */
    function requestPagePermission() {
      if (typeof Notification === 'undefined' || typeof window === 'undefined') return () => {}
      if (Notification.permission !== 'default') return () => {}
      const ask = () => {
        try {
          const result = Notification.requestPermission()
          if (result && typeof result.then === 'function') result.catch(() => {})
        } catch (error) {
          console.warn('[session-notifications] запрос разрешения не удался:', error)
        }
      }
      ask()
      const retry = () => {
        if (Notification.permission === 'default') ask()
      }
      const options = { capture: true, once: true }
      window.addEventListener('pointerdown', retry, options)
      window.addEventListener('keydown', retry, options)
      return () => {
        window.removeEventListener('pointerdown', retry, true)
        window.removeEventListener('keydown', retry, true)
      }
    }

    const inject = ['sessions', 'locale']

    function apply(ctx) {
      ctx.effect(
        () => ctx.locale.register(NS, { en: EN, ru: RU }),
        'session-notifications: dictionaries',
      )
      // Текст берём у привязки, а не из словаря: bind читает активный язык в
      // момент показа, поэтому уведомление следует за сменой языка в интерфейсе.
      const t = ctx.locale.bind(NS)
      ctx.effect(requestPagePermission, 'session-notifications: notification permission')
      ctx.effect(() => watchSessions(ctx, t), 'session-notifications: session stop watcher')
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})

(function () {
  var KEY = 'qamra-theme'
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null

  function stored() {
    try {
      var value = window.localStorage.getItem(KEY)
      return value === 'light' || value === 'dark' || value === 'system' ? value : 'system'
    } catch (error) {
      return 'system'
    }
  }

  function resolved(preference) {
    if (preference === 'light' || preference === 'dark') return preference
    return media && media.matches ? 'dark' : 'light'
  }

  function apply() {
    var theme = resolved(stored())
    document.documentElement.setAttribute('data-theme', theme)
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0e0f11' : '#fbfbfc')
  }

  apply()

  if (media) {
    var onChange = function () {
      if (stored() === 'system') apply()
    }
    if (media.addEventListener) media.addEventListener('change', onChange)
    else if (media.addListener) media.addListener(onChange)
  }

  window.addEventListener('storage', function (event) {
    if (event.key === KEY) apply()
  })
})()

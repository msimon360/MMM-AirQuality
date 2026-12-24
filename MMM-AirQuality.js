/* MagicMirror²
 * Module: AirQuality
 *
 * By Christopher Fenner http://github.com/CFenner
 * MIT Licensed.
 */
Module.register('MMM-AirQuality', {
  // Default module config.
  defaults: {
    initialDelay: 0,
    location: '',
    showLocation: true,
    showIndex: true,
    appendLocationNameToHeader: true,
    updateInterval: 30, // every 30 minutes
    animationSpeed: 1000,
    token: '',
    apiBase: 'api.waqi.info/',
    dataEndpoint: 'feed/',
  },
  notifications: {
    DATA: 'AIR_QUALITY_DATA',
    DATA_RESPONSE: 'AIR_QUALITY_DATA_RESPONSE',
  },
  colors: {
    GOOD: '#009966',
    MODERATE: '#ffde33',
    UNHEALTHY_FOR_SENSITIVE_GROUPS: '#ff9933',
    UNHEALTHY: '#cc0033',
    VERY_UNHEALTHY: '#660099',
    HAZARDOUS: '#7e0023',
    UNKNOWN: '#333333',
  },
  start: function () {
    const self = this
    Log.info(`Starting module: ${this.name}`)
    self.loaded = false
    self.errorMessage = ''

    if (this.config.token !== '' && this.config.location !== '') {
      setTimeout(function () {
        self.sendSocketNotification(self.notifications.DATA, { identifier: self.identifier, config: self.config })
      }, this.config.initialDelay * 1000)

      // set auto-update
      setInterval(function () {
        self.sendSocketNotification(self.notifications.DATA, { identifier: self.identifier, config: self.config })
      }, this.config.updateInterval * 60 * 1000 + this.config.initialDelay * 1000)
    }
  },
  numericAqi: function (value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
    if (typeof value === 'string' && value.trim() !== '' && value.trim() !== '-') {
      const parsed = Number(value)
      if (Number.isFinite(parsed)) {
        return parsed
      }
    }
    return null
  },
  aqiFromIaqi: function (iaqi) {
    if (!iaqi || typeof iaqi !== 'object') {
      return null
    }
    const keys = ['pm25', 'pm10', 'o3', 'no2', 'so2', 'co']
    let best = null
    for (let i = 0; i < keys.length; i++) {
      const entry = iaqi[keys[i]]
      const value = this.numericAqi(entry && typeof entry === 'object' ? entry.v : entry)
      if (value != null && (best == null || value > best)) {
        best = value
      }
    }
    return best
  },
  updateData: function (response) {
    this.loaded = true
    this.errorMessage = ''
    const payload = (response && response.data) || {}
    const city = payload.city
    this.data.city = typeof city === 'string' ? city : ((city && city.name) || '')
    const aqi = this.numericAqi(payload.aqi)
    const value = aqi != null ? aqi : this.aqiFromIaqi(payload.iaqi)
    this.data.value = value != null ? value : payload.aqi
    this.data.impact = this.getImpact(this.data.value)
    this.data.color = this.colors[this.data.impact]
  },
  getImpact: function (index) {
    const value = Number(index)
    if (!Number.isFinite(value)) {
      return 'UNKNOWN'
    }
    if (value < 51) return 'GOOD'
    if (value < 101) return 'MODERATE'
    if (value < 151) return 'UNHEALTHY_FOR_SENSITIVE_GROUPS'
    if (value < 201) return 'UNHEALTHY'
    if (value < 301) return 'VERY_UNHEALTHY'
    if (value > 300) return 'HAZARDOUS'
    return 'UNKNOWN'
  },
  // Drop leading city tokens already present in the header
  // (Dallas TX + Dallas Bexar Street → Dallas TX Bexar Street).
  collapseDuplicateCity: function (header, city) {
    const headerText = String(header || '').trim()
    const cityText = String(city || '').trim()
    if (!cityText) {
      return headerText
    }
    if (!headerText) {
      return cityText
    }

    const headerTokens = headerText.split(/\s+/).map(function (token) {
      return token.toLowerCase()
    })
    const cityTokens = cityText.split(/\s+/)
    let skip = 0
    while (skip < cityTokens.length && headerTokens.includes(cityTokens[skip].toLowerCase())) {
      skip += 1
    }
    const remainder = cityTokens.slice(skip).join(' ')
    return remainder ? `${headerText} ${remainder}` : headerText
  },
  // Override getHeader method.
  getHeader: function () {
    let header = ''
    if (this.data.header !== '') {
      if (this.data.header === undefined) {
        header += this.translate('HEADER')
      } else {
        header += this.data.header
      }
    }

    if (this.loaded && this.config.appendLocationNameToHeader) {
      header = this.collapseDuplicateCity(header, this.data.city)
    }
    return header
  },
  getTemplate: function () {
    return `${this.name}.njk`
  },
  getTemplateData: function () {
    let message = ''
    if (this.config.token === '') {
      message = `Please set a token for ${this.name}!<br>You can acquire one at <a href='https://aqicn.org/data-platform/token/'>https://aqicn.org/data-platform/token/</a>.`
    } else if (this.config.location === '') {
      message = `Please set a location for ${this.name}!`
    }

    return {
      loaded: this.loaded,
      city: this.data.city,
      index: this.data.value,
      impact: this.translate(this.data.impact),
      color: this.data.color,
      showLocation: this.config.showLocation && !this.config.appendLocationNameToHeader,
      showIndex: this.config.showIndex,
      labelLoading: this.translate('LOADING'),
      message,
      error: this.errorMessage,
    }
  },
  getTranslations: function () {
    return {
      en: 'l10n/en.json', // fallback language
      de: 'l10n/de.json',
    }
  },
  getScripts: function () {
    return ['//cdnjs.cloudflare.com/ajax/libs/jquery/2.2.2/jquery.js']
  },
  getStyles: function () {
    return ['https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css']
  },
  socketNotificationReceived: function (notification, payload) {
    const self = this
    Log.debug('received ' + notification)
    switch (notification) {
      case self.notifications.DATA_RESPONSE:
        if (payload.identifier === this.identifier) {
          if (payload.status === 'OK') {
            self.updateData(payload.payloadReturn)
            self.updateDom(this.animationSpeed)
          } else {
            Log.error(`${this.name}: DATA FAILED ${payload.message}`)
            self.errorMessage = payload.message || 'Air quality update failed'
            self.updateDom(this.animationSpeed)
          }
        }
        break
    }
  },
})

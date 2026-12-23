/* MagicMirror²
 * Module: MMM-AirQuality
 *
 * Uses Node's https module instead of fetch(). Electron/undici fetch() fails
 * after MagicMirror 2.27+ with TypeError: fetch failed
 * (see CFenner/MMM-AirQuality#57).
 *
 * By Christopher Fenner https://github.com/CFenner
 * MIT Licensed.
 */

const https = require('node:https')
const { URL } = require('node:url')

const REQUEST_TIMEOUT_MS = 30000
const MAX_ATTEMPTS = 5
const BASE_DELAY_MS = 2000
const BACKGROUND_RETRY_MS = 60 * 1000
const AQI_POLLUTANTS = ['pm25', 'pm10', 'o3', 'no2', 'so2', 'co']

function redactToken (urlString) {
  return String(urlString).replace(/([?&]token=)[^&]*/i, '$1REDACTED')
}

function formatError (error) {
  if (error == null) {
    return 'Unknown error'
  }
  if (typeof error === 'string') {
    return error.trim() || 'Unknown error'
  }
  const parts = []
  if (error.code) {
    parts.push(String(error.code))
  }
  if (error.message) {
    parts.push(String(error.message))
  }
  if (error.cause && error.cause.message) {
    parts.push(String(error.cause.message))
  }
  if (parts.length) {
    return parts.join(': ')
  }
  const asString = String(error)
  return asString && asString !== '[object Object]' ? asString : 'Unknown error'
}

function getJson (urlString) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = new URL(urlString)
    } catch (error) {
      reject(error)
      return
    }

    const request = https.get({
      hostname: parsed.hostname,
      path: `${parsed.pathname}${parsed.search}`,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MMM-AirQuality/2.1 (MagicMirror)',
      },
      family: 4,
      timeout: REQUEST_TIMEOUT_MS,
    }, (response) => {
      const { statusCode } = response
      if (statusCode < 200 || statusCode >= 300) {
        response.resume()
        reject(new Error(`HTTP ${statusCode}`))
        return
      }

      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => {
        body += chunk
      })
      response.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (error) {
          reject(new Error(`Invalid JSON: ${error.message}`))
        }
      })
    })

    request.on('timeout', () => {
      request.destroy(new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`))
    })
    request.on('error', reject)
  })
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function backoffDelay (attempt) {
  return Math.min(BASE_DELAY_MS * (2 ** (attempt - 1)), BACKGROUND_RETRY_MS)
}

function isRetryable (message) {
  const msg = String(message).toLowerCase()
  return !(msg.includes('invalid key') || msg.includes('unknown station') || msg.includes('unknown id'))
}

function waqiErrorMessage (result) {
  if (result == null) {
    return 'Empty WAQI response'
  }
  if (result.data && typeof result.data === 'object' && result.data.msg) {
    return String(result.data.msg)
  }
  if (typeof result.data === 'string' && result.data.trim()) {
    return result.data
  }
  if (result.status && result.status !== 'ok') {
    return `WAQI status ${result.status}`
  }
  return 'Unknown WAQI error'
}

function numericAqi (value) {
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
}

function aqiFromIaqi (iaqi) {
  if (!iaqi || typeof iaqi !== 'object') {
    return null
  }
  let best = null
  for (const key of AQI_POLLUTANTS) {
    const entry = iaqi[key]
    const value = numericAqi(entry && typeof entry === 'object' ? entry.v : entry)
    if (value != null && (best == null || value > best)) {
      best = value
    }
  }
  return best
}

function normalizeResult (result) {
  if (!result || result.status !== 'ok' || !result.data || typeof result.data !== 'object') {
    return null
  }
  const city = result.data.city
  const hasCity = typeof city === 'string'
    ? city.trim() !== ''
    : !!(city && (city.name || city.url))
  if (!hasCity) {
    return null
  }
  const aqi = numericAqi(result.data.aqi)
  if (aqi != null) {
    result.data.aqi = aqi
    return result
  }
  const fallback = aqiFromIaqi(result.data.iaqi)
  if (fallback != null) {
    result.data.aqi = fallback
    result.data.aqiSource = 'iaqi'
  }
  return result
}

module.exports = {
  notifications: {
    DATA: 'AIR_QUALITY_DATA',
    DATA_RESPONSE: 'AIR_QUALITY_DATA_RESPONSE',
  },
  start: function () {
    console.log('AirQuality helper started ...')
    this._retryTimer = null
  },
  loadData: async function (payload) {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer)
      this._retryTimer = null
    }

    const url = `https://${payload.config.apiBase}${payload.config.dataEndpoint}${payload.config.location}/?token=${payload.config.token}`
    console.log(`AirQuality-Fetcher: ${redactToken(url)}`)

    let lastError = 'Unknown error'
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const raw = await getJson(url)
        const result = normalizeResult(raw)
        if (result) {
          this.sendSocketNotification(this.notifications.DATA_RESPONSE, {
            payloadReturn: result,
            status: 'OK',
            identifier: payload.identifier,
          })
          return
        }
        lastError = waqiErrorMessage(raw)
        if (!isRetryable(lastError)) {
          console.error(`AirQuality-Fetcher: ${lastError}`)
          this.sendSocketNotification(this.notifications.DATA_RESPONSE, {
            status: 'ERROR',
            message: lastError,
            identifier: payload.identifier,
          })
          return
        }
      } catch (error) {
        lastError = formatError(error)
      }

      if (attempt < MAX_ATTEMPTS) {
        const delay = backoffDelay(attempt)
        console.warn(`AirQuality-Fetcher: ${lastError} (attempt ${attempt}/${MAX_ATTEMPTS}), retrying in ${Math.round(delay / 1000)}s`)
        await sleep(delay)
      }
    }

    console.error(`AirQuality-Fetcher: giving up after ${MAX_ATTEMPTS} attempts: ${lastError}; retrying in ${BACKGROUND_RETRY_MS / 1000}s`)
    this.sendSocketNotification(this.notifications.DATA_RESPONSE, {
      status: 'ERROR',
      message: lastError,
      identifier: payload.identifier,
    })
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null
      this.loadData(payload)
    }, BACKGROUND_RETRY_MS)
  },
  socketNotificationReceived: function (notification, payload) {
    switch (notification) {
      case this.notifications.DATA:
        console.log(`AirQuality-Fetcher: Loading data of ${payload.config.location} for module ${payload.identifier}`)
        this.loadData(payload)
        break
    }
  },
}

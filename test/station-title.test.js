'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

let AirQuality
global.Module = {
  register (_name, definition) {
    AirQuality = definition
  },
}
global.Log = { info () {}, debug () {}, error () {} }
require('../MMM-AirQuality.js')

function headerFor ({ header, city, loaded = true, append = true }) {
  const self = Object.create(AirQuality)
  self.data = { header, city }
  self.config = { appendLocationNameToHeader: append }
  self.loaded = loaded
  self.translate = () => 'Air Quality'
  return self.getHeader()
}

describe('collapseDuplicateCity', () => {
  it('collapses Dallas TX + Dallas Bexar Street', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('Dallas TX', 'Dallas Bexar Street'),
      'Dallas TX Bexar Street',
    )
  })

  it('is case-insensitive when matching the duplicated city', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('Dallas TX', 'dallas Bexar Street'),
      'Dallas TX Bexar Street',
    )
  })

  it('strips a fully overlapping station name', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('Dallas TX', 'Dallas TX'),
      'Dallas TX',
    )
  })

  it('keeps a station name with no overlapping city', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('Dallas TX', 'Fort Worth'),
      'Dallas TX Fort Worth',
    )
  })

  it('returns the header when the city is empty', () => {
    assert.equal(AirQuality.collapseDuplicateCity('Dallas TX', ''), 'Dallas TX')
  })

  it('returns the city when the header is empty', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('', 'Dallas Bexar Street'),
      'Dallas Bexar Street',
    )
  })

  it('collapses a multi-word city prefix', () => {
    assert.equal(
      AirQuality.collapseDuplicateCity('New York NY', 'New York Manhattan'),
      'New York NY Manhattan',
    )
  })
})

describe('getHeader', () => {
  it('shows Dallas TX Bexar Street instead of Dallas TX Dallas Bexar Street', () => {
    assert.equal(
      headerFor({ header: 'Dallas TX', city: 'Dallas Bexar Street' }),
      'Dallas TX Bexar Street',
    )
  })

  it('does not append the station name before data loads', () => {
    assert.equal(
      headerFor({ header: 'Dallas TX', city: 'Dallas Bexar Street', loaded: false }),
      'Dallas TX',
    )
  })

  it('does not append when appendLocationNameToHeader is false', () => {
    assert.equal(
      headerFor({ header: 'Dallas TX', city: 'Dallas Bexar Street', append: false }),
      'Dallas TX',
    )
  })
})

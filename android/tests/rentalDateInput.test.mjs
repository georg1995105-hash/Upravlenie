import assert from 'node:assert/strict'
import {nextMonthDate} from '../src/rentalDateInput.mjs'
for(const [a,b] of [
 ['2027-01-31','2027-02-28'],['2028-01-31','2028-02-29'],
 ['2027-02-10','2027-03-10'],['2026-12-31','2027-01-31'],
 ['2027-04-30','2027-05-30'],['2000-01-31','2000-02-29'],
 ['1900-01-31','1900-02-28'],['0001-01-31','0001-02-28'],
 ['2027-02-29',null],['2027-04-31',null],['2027-02-10T00:00:00Z',null],
 ['10.02.2027',null],['9999-12-31',null],['',null],[null,null]
])assert.equal(nextMonthDate(a),b,a)
console.log('PASS next-date suggestion, no save or auto-renew')

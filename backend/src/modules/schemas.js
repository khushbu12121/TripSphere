const { z } = require('zod');

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Invalid date');
const uuid = z.string().uuid();
const money = z.union([z.number(), z.string()]).transform((v) => String(v)).refine((v) => /^\d{1,10}(\.\d{1,2})?$/.test(v), 'Invalid amount');
const password = z.string().min(8, 'At least 8 characters').max(72).regex(/[A-Za-z]/, 'Must contain a letter').regex(/\d/, 'Must contain a number');
const csv = z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(','))).map((s) => s.trim()).filter(Boolean));
const idParam = z.object({ id: uuid });

const PROPERTY_TYPES = ['hotel', 'resort', 'boutique', 'villa', 'apartment', 'lodge', 'heritage'];

module.exports = { z, isoDate, uuid, money, password, csv, idParam, PROPERTY_TYPES };

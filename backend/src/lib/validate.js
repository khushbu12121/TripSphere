const { Errors } = require('./errors');

// validate({ body, query, params }) — replaces req[x] with the parsed (coerced) value.
module.exports = (schemas) => (req, _res, next) => {
  try {
    for (const key of ['params', 'query', 'body']) {
      if (!schemas[key]) continue;
      const result = schemas[key].safeParse(req[key] ?? {});
      if (!result.success) {
        return next(Errors.validation(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
      }
      if (key === 'query') Object.defineProperty(req, 'query', { value: result.data, writable: true });
      else req[key] = result.data;
    }
    next();
  } catch (e) { next(e); }
};

function validate(schema, target = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || target,
        message: issue.message,
      }));
      return res.status(400).json({
        error: 'Validation failed',
        details,
      });
    }

    req.validated = req.validated || {};
    req.validated[target] = result.data;
    if (target === 'body') {
      req.body = result.data;
    }
    return next();
  };
}

module.exports = validate;

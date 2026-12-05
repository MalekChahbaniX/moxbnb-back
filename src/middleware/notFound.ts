import { Request, Response, NextFunction } from 'express';

export const notFound = (req: Request, _res: Response, next: NextFunction) => {
  // statusCode is read by errorHandler, which would otherwise answer 500.
  const error: Error & { statusCode?: number } = new Error(`Not Found - ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
};

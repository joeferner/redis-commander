import type { ProblemDetails as CovenixProblemDetails } from 'covenix';

/** RFC 9457 Problem Details: the body of all error responses of the API (content type application/problem+json),
 *  the schema of covenix (component "ProblemDetails"), document error responses with @ReturnsProblem */
export { ProblemDetailsSchema as ProblemDetails } from 'covenix';
export type ProblemDetails = CovenixProblemDetails;

// express-partials has no type declarations: layout support for the views (layout.ejs)

declare module 'express-partials' {
  /** middleware that renders a view inside the layout given as "layout" of the view options */
  export default function partials(): import('express').RequestHandler;
}

/** `?redirect` redirects the navigation from a route middleware, the scenario the tests drive. */
export default defineNuxtRouteMiddleware((to) => {
  if (to.query['redirect'] !== undefined) {
    return navigateTo('/product/4');
  }
  return undefined;
});

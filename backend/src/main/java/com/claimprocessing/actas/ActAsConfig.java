package com.claimprocessing.actas;

import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Act-as (U-1, DEC-5): a {@link CurrentUser} controller parameter is resolved from {@code X-User}.
 * Missing or unknown users get 401; admin-only actions call {@link CurrentUser#requireAdmin()}
 * and get 403. Production swaps the header for the authenticated principal; nothing else changes.
 */
@Configuration
public class ActAsConfig implements WebMvcConfigurer {

  public static final String HEADER = "X-User";

  // Lazy: @WebMvcTest slices load every WebMvcConfigurer, and most of them never resolve a user.
  private final ObjectProvider<AppUsers> users;

  public ActAsConfig(ObjectProvider<AppUsers> users) {
    this.users = users;
  }

  @Override
  public void addArgumentResolvers(List<HandlerMethodArgumentResolver> resolvers) {
    resolvers.add(new HandlerMethodArgumentResolver() {
      @Override
      public boolean supportsParameter(MethodParameter parameter) {
        return parameter.getParameterType() == CurrentUser.class;
      }

      @Override
      public Object resolveArgument(MethodParameter parameter, ModelAndViewContainer mav,
          NativeWebRequest request, WebDataBinderFactory binders) {
        String name = request.getHeader(HEADER);
        if (name == null || name.isBlank()) {
          throw new NoActingUserException("Missing " + HEADER + " header");
        }
        return users.getObject().find(name).orElseThrow(() -> new NoActingUserException("Unknown or inactive user " + name));
      }
    });
  }

  @RestControllerAdvice
  static class ActAsExceptionHandler {

    @ExceptionHandler(NoActingUserException.class)
    ProblemDetail noUser(NoActingUserException e) {
      return ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, e.getMessage());
    }

    @ExceptionHandler(ForbiddenException.class)
    ProblemDetail forbidden(ForbiddenException e) {
      return ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, e.getMessage());
    }
  }
}

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { CurrentUser } from './current-user.decorator.js';
import { AdminGuard } from './admin.guard.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import type { AuthPrincipal } from './auth.types.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshTokenDto } from './dto/refresh-token.dto.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Inicia sesión como administrador',
    description:
      'Valida correo y contraseña. Devuelve accessToken, refreshToken y un perfil seguro. Límite: 5 intentos por minuto e IP.',
  })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rota los tokens de sesión',
    description:
      'Envía el refreshToken vigente. Lo invalida y devuelve un par nuevo; los tokens expirados, revocados o ya rotados se rechazan.',
  })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard, AdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cierra la sesión del administrador',
    description:
      'Requiere access token Bearer. Revoca el refresh token almacenado; el access token actual vence según su TTL.',
  })
  logout(@CurrentUser() user: AuthPrincipal) {
    return this.auth.logout(user.sub);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, AdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consulta el perfil autenticado',
    description: 'Requiere access token Bearer y devuelve únicamente id, correo, nombre y rol.',
  })
  me(@CurrentUser() user: AuthPrincipal) {
    return this.auth.me(user);
  }
}
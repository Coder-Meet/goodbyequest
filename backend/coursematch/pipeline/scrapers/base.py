"""
Base Industrial Scraper with retry logic, proxy rotation, and robust error handling.

This is the foundation class that all scrapers inherit from.
"""

import logging
from typing import Optional, Dict, Any
import requests
from tenacity import (
    retry, 
    stop_after_attempt, 
    wait_exponential, 
    retry_if_exception_type,
    before_sleep_log
)
from fake_useragent import UserAgent

from pipeline.config import Config
from pipeline.proxy import ProxyManager


class IndustrialScraper:
    """
    Industrial-grade web scraper with:
    - Automatic retry with exponential backoff (Tenacity)
    - Proxy rotation (stubbed, configurable)
    - User-Agent rotation
    - Comprehensive logging
    - Graceful error handling
    """
    
    def __init__(self, name: str) -> None:
        """
        Initialize the scraper.
        
        Args:
            name: Logger name for this scraper instance.
        """
        self.name = name
        self.logger = logging.getLogger(name)
        self.proxy_manager = ProxyManager()
        self.ua = UserAgent()
        self.session = requests.Session()
        
        # Set default session headers
        self.session.headers.update({
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.5",
            "Accept-Encoding": "gzip, deflate",
            "Connection": "keep-alive",
        })
    
    def _get_headers(self) -> Dict[str, str]:
        """
        Generate request headers with rotated User-Agent.
        
        Returns:
            Dict of HTTP headers.
        """
        return {
            "User-Agent": self.ua.random,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.5",
            "Referer": "https://classes.uwaterloo.ca/",
            "Cache-Control": "no-cache",
        }
    
    @retry(
        stop=stop_after_attempt(Config.MAX_RETRIES),
        wait=wait_exponential(multiplier=1, min=Config.RETRY_DELAY, max=30),
        retry=retry_if_exception_type((
            requests.exceptions.Timeout, 
            requests.exceptions.ConnectionError,
            requests.exceptions.HTTPError
        )),
        before_sleep=before_sleep_log(logging.getLogger("RetryLogger"), logging.WARNING)
    )
    def make_request(
        self, 
        method: str, 
        url: str, 
        data: Optional[Dict[str, Any]] = None, 
        params: Optional[Dict[str, Any]] = None,
        timeout: int = 15
    ) -> requests.Response:
        """
        Make an HTTP request with automatic retry and proxy rotation.
        
        Args:
            method: HTTP method (GET, POST, etc.)
            url: Target URL
            data: Form data for POST requests
            params: Query parameters
            timeout: Request timeout in seconds
            
        Returns:
            requests.Response object
            
        Raises:
            requests.exceptions.RequestException: After all retries exhausted
        """
        proxy = self.proxy_manager.get_next_proxy()
        headers = self._get_headers()
        
        proxy_info = proxy['http'] if proxy else 'Direct'
        self.logger.debug(f"[{method}] {url} via {proxy_info}")
        
        try:
            response = self.session.request(
                method=method,
                url=url,
                data=data,
                params=params,
                headers=headers,
                proxies=proxy,
                timeout=timeout,
                allow_redirects=True
            )
            response.raise_for_status()
            
            # Report success to proxy manager
            if proxy:
                self.proxy_manager.report_success(proxy)
            
            self.logger.info(f"✓ {method} {url} [{response.status_code}]")
            return response
            
        except requests.exceptions.HTTPError as e:
            self.logger.warning(f"HTTP Error {e.response.status_code} for {url}")
            if proxy:
                self.proxy_manager.report_failure(proxy)
            raise
            
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
            self.logger.warning(f"Connection error for {url}: {type(e).__name__}")
            if proxy:
                self.proxy_manager.report_failure(proxy)
            raise
            
        except Exception as e:
            self.logger.error(f"Unexpected error for {url}: {e}")
            if proxy:
                self.proxy_manager.report_failure(proxy)
            raise
    
    def get(self, url: str, params: Optional[Dict[str, Any]] = None) -> requests.Response:
        """Convenience method for GET requests."""
        return self.make_request("GET", url, params=params)
    
    def post(self, url: str, data: Optional[Dict[str, Any]] = None) -> requests.Response:
        """Convenience method for POST requests."""
        return self.make_request("POST", url, data=data)
